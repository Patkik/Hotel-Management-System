import {
  CancelHoldSchema,
  canSellCategoryNight,
  CreateHoldSchema,
  CURRENCY,
  ExpireHoldsNowSchema,
  type CancelHoldResponse,
  type CreateHoldResponse,
  type ExpireHoldsNowResponse,
  type HoldDoc,
  type PropertyDoc,
  type RoomCategoryDoc,
  type RoomDoc,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { requireStaff } from '../auth/rbac';
import { FieldValue, Timestamp, db } from '../firebase';
import { defaultPaymentGateway } from '../payments/paymongoClient';
import {
  computeNightsOrThrow,
  loadCategoryRateRules,
  parseSchema,
  quoteStayNightsCentavos,
  txGetAllSorted,
  writeAuditLog,
} from '../transactions/slotLock';

async function expireSingleHold(
  propertyId: string,
  holdId: string,
  actorUid: string,
): Promise<boolean> {
  const propRef = db.collection('properties').doc(propertyId);
  const holdRef = propRef.collection('holds').doc(holdId);
  const preHoldSnap = await holdRef.get();
  if (!preHoldSnap.exists) return false;
  const preHold = preHoldSnap.data() as HoldDoc;
  if (preHold.status !== 'active') return false;

  const nights = computeNightsOrThrow(preHold.checkIn, preHold.checkOut);
  const sessionRef = preHold.paymentSessionId
    ? propRef.collection('paymentSessions').doc(preHold.paymentSessionId)
    : null;

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [holdRef];
    if (sessionRef) refsToRead.push(sessionRef);
    for (const dateKey of nights) {
      refsToRead.push(
        propRef.collection('availability').doc(`${preHold.categoryId}_${dateKey}`),
      );
      if (preHold.roomId) {
        refsToRead.push(
          propRef.collection('roomSchedules').doc(`${preHold.roomId}_${dateKey}`),
        );
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    const holdSnap = snaps.get(holdRef.path)!;
    if (!holdSnap.exists) return false;
    const hold = holdSnap.data() as HoldDoc;
    if (hold.status !== 'active') return false;

    for (const dateKey of nights) {
      const availRef = propRef
        .collection('availability')
        .doc(`${hold.categoryId}_${dateKey}`);
      const availSnap = snaps.get(availRef.path);
      if (availSnap?.exists) {
        const activeHolds = Number(availSnap.data()?.activeHolds ?? 0);
        tx.update(availRef, { activeHolds: Math.max(0, activeHolds - 1) });
      }
      if (hold.roomId) {
        const schedRef = propRef
          .collection('roomSchedules')
          .doc(`${hold.roomId}_${dateKey}`);
        const schedSnap = snaps.get(schedRef.path);
        if (schedSnap?.exists && schedSnap.data()?.holdId === hold.id) {
          tx.delete(schedRef);
        }
      }
    }

    tx.update(holdRef, {
      status: 'expired',
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (sessionRef) {
      const sessionSnap = snaps.get(sessionRef.path);
      if (sessionSnap?.exists && sessionSnap.data()?.status === 'pending') {
        tx.update(sessionRef, {
          status: 'expired',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    writeAuditLog(tx, propertyId, {
      actorUid,
      actorRole: 'system',
      action: 'hold.expired',
      targetPath: holdRef.path,
      metadata: {
        holdId: hold.id,
        categoryId: hold.categoryId,
        roomId: hold.roomId,
      },
    });

    return true;
  });
}

export const createHold = onCall(async (request): Promise<CreateHoldResponse> => {
  const input = parseSchema(CreateHoldSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
  const nights = computeNightsOrThrow(input.checkIn, input.checkOut);
  const rules = await loadCategoryRateRules(input.propertyId, input.categoryId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const catRef = propRef.collection('roomCategories').doc(input.categoryId);
  const roomRef = input.roomId ? propRef.collection('rooms').doc(input.roomId) : null;
  const idemRef = propRef.collection('idempotency').doc(input.idempotencyKey);

  const existingIdem = await idemRef.get();
  if (existingIdem.exists) {
    return existingIdem.data()!.result as CreateHoldResponse;
  }

  const holdRef = propRef.collection('holds').doc();
  const sessionRef = propRef.collection('paymentSessions').doc();

  const [prePropSnap, preCatSnap] = await Promise.all([propRef.get(), catRef.get()]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  if (!preCatSnap.exists) {
    throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
  }
  const preCat = preCatSnap.data() as RoomCategoryDoc;
  const quote = quoteStayNightsCentavos(preCat.baseRateCentavos, nights, rules);
  const amountCentavos = quote.totalCentavos;
  const methodHint = input.methodHint ?? 'qrph';

  const gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
    propertyId: input.propertyId,
    sessionId: sessionRef.id,
    targetType: 'hold',
    targetId: holdRef.id,
    amountCentavos,
    currency: CURRENCY,
    methodHint,
    description: `${preCat.name} Hold (${input.checkIn} to ${input.checkOut})`,
  });

  const ttlMinutes = input.ttlMinutes ?? 60;
  const expiresAtMs = Date.now() + ttlMinutes * 60_000;
  const expiresAtTs = Timestamp.fromMillis(expiresAtMs);

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [idemRef, propRef, catRef];
    if (roomRef) refsToRead.push(roomRef);
    for (const dateKey of nights) {
      refsToRead.push(propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`));
      if (input.roomId) {
        refsToRead.push(propRef.collection('roomSchedules').doc(`${input.roomId}_${dateKey}`));
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    const idemSnap = snaps.get(idemRef.path)!;
    if (idemSnap.exists) {
      return idemSnap.data()!.result as CreateHoldResponse;
    }

    const propSnap = snaps.get(propRef.path)!;
    const catSnap = snaps.get(catRef.path)!;
    const property = propSnap.data() as PropertyDoc;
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
          `Room ${room.roomNumber} belongs to '${room.categoryId}', not '${input.categoryId}'`,
        );
      }
      if (room.housekeepingStatus === 'out_of_order') {
        throw new HttpsError('failed-precondition', `Room ${room.roomNumber} is out_of_order`);
      }
      for (const dateKey of nights) {
        const schedRef = propRef.collection('roomSchedules').doc(`${input.roomId}_${dateKey}`);
        if (snaps.get(schedRef.path)?.exists) {
          throw new HttpsError(
            'already-exists',
            `Room ${room.roomNumber} is already locked on ${dateKey}`,
          );
        }
      }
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
        const overbookingBuffer = Number(avail.overbookingBuffer ?? property.overbookingBuffer ?? 0);

        if (!canSellCategoryNight({ sold, activeHolds, physicalRooms, overbookingBuffer })) {
          throw new HttpsError(
            'failed-precondition',
            `Category '${input.categoryId}' has no available inventory on ${dateKey}`,
          );
        }
        tx.update(availRef, { activeHolds: activeHolds + 1 });
      } else {
        const physicalRooms = category.physicalRoomCount;
        const overbookingBuffer = property.overbookingBuffer ?? 0;
        if (!canSellCategoryNight({ sold: 0, activeHolds: 0, physicalRooms, overbookingBuffer })) {
          throw new HttpsError(
            'failed-precondition',
            `Category '${input.categoryId}' has no physical rooms on ${dateKey}`,
          );
        }
        tx.set(availRef, {
          categoryId: input.categoryId,
          dateKey,
          physicalRooms,
          overbookingBuffer,
          sold: 0,
          activeHolds: 1,
          rateCentavos: quote.nightlyRates[i]!,
        });
      }

      if (input.roomId) {
        const schedRef = propRef.collection('roomSchedules').doc(`${input.roomId}_${dateKey}`);
        tx.set(schedRef, {
          roomId: input.roomId,
          dateKey,
          categoryId: input.categoryId,
          lockType: 'hold',
          bookingId: null,
          holdId: holdRef.id,
          status: 'held',
        });
      }
    }

    tx.set(holdRef, {
      id: holdRef.id,
      propertyId: input.propertyId,
      categoryId: input.categoryId,
      roomId: input.roomId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      channel: input.channel,
      guestName: input.guestName,
      guestContact: input.guestContact,
      amountCentavos,
      currency: CURRENCY,
      status: 'active',
      paymentSessionId: sessionRef.id,
      checkoutUrl: gatewayOutput.checkoutUrl,
      bookingId: null,
      expiresAt: expiresAtTs,
      createdByUid: staff.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(sessionRef, {
      id: sessionRef.id,
      propertyId: input.propertyId,
      targetType: 'hold',
      targetId: holdRef.id,
      provider: 'paymongo',
      paymongoSessionId: gatewayOutput.paymongoSessionId,
      methodHint,
      amountCentavos,
      currency: CURRENCY,
      status: 'pending',
      checkoutUrl: gatewayOutput.checkoutUrl,
      idempotencyKey: `hold_${input.idempotencyKey}`,
      paidAt: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const response: CreateHoldResponse = {
      holdId: holdRef.id,
      amountCentavos,
      currency: CURRENCY,
      status: 'active',
      expiresAtMs,
      paymentSessionId: sessionRef.id,
      checkoutUrl: gatewayOutput.checkoutUrl,
    };

    tx.set(idemRef, {
      key: input.idempotencyKey,
      uid: staff.uid,
      operation: 'createHold',
      result: response,
      createdAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'hold.created',
      targetPath: holdRef.path,
      metadata: {
        holdId: holdRef.id,
        channel: input.channel,
        amountCentavos,
      },
    });

    return response;
  });
});

export const cancelHold = onCall(async (request): Promise<CancelHoldResponse> => {
  const input = parseSchema(CancelHoldSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const holdRef = propRef.collection('holds').doc(input.holdId);
  const preHoldSnap = await holdRef.get();
  if (!preHoldSnap.exists) {
    throw new HttpsError('not-found', `Hold '${input.holdId}' not found`);
  }
  const preHold = preHoldSnap.data() as HoldDoc;
  const nights = computeNightsOrThrow(preHold.checkIn, preHold.checkOut);
  const sessionRef = preHold.paymentSessionId
    ? propRef.collection('paymentSessions').doc(preHold.paymentSessionId)
    : null;

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [holdRef];
    if (sessionRef) refsToRead.push(sessionRef);
    for (const dateKey of nights) {
      refsToRead.push(propRef.collection('availability').doc(`${preHold.categoryId}_${dateKey}`));
      if (preHold.roomId) {
        refsToRead.push(propRef.collection('roomSchedules').doc(`${preHold.roomId}_${dateKey}`));
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    const holdSnap = snaps.get(holdRef.path)!;
    if (!holdSnap.exists) {
      throw new HttpsError('not-found', `Hold '${input.holdId}' not found`);
    }
    const hold = holdSnap.data() as HoldDoc;
    if (hold.status !== 'active') {
      throw new HttpsError(
        'failed-precondition',
        `Cannot cancel hold with status '${hold.status}'`,
      );
    }

    for (const dateKey of nights) {
      const availRef = propRef.collection('availability').doc(`${hold.categoryId}_${dateKey}`);
      const availSnap = snaps.get(availRef.path);
      if (availSnap?.exists) {
        const activeHolds = Number(availSnap.data()?.activeHolds ?? 0);
        tx.update(availRef, { activeHolds: Math.max(0, activeHolds - 1) });
      }
      if (hold.roomId) {
        const schedRef = propRef.collection('roomSchedules').doc(`${hold.roomId}_${dateKey}`);
        const schedSnap = snaps.get(schedRef.path);
        if (schedSnap?.exists && schedSnap.data()?.holdId === hold.id) {
          tx.delete(schedRef);
        }
      }
    }

    tx.update(holdRef, {
      status: 'cancelled',
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (sessionRef) {
      const sessionSnap = snaps.get(sessionRef.path);
      if (sessionSnap?.exists && sessionSnap.data()?.status === 'pending') {
        tx.update(sessionRef, {
          status: 'expired',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'hold.cancelled',
      targetPath: holdRef.path,
      metadata: {
        holdId: hold.id,
      },
    });

    return {
      holdId: hold.id,
      status: 'cancelled',
    };
  });
});

export const expireHoldsNow = onCall(async (request): Promise<ExpireHoldsNowResponse> => {
  const input = parseSchema(ExpireHoldsNowSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const nowTs = Timestamp.now();
  const expiredSnap = await db
    .collection('properties')
    .doc(input.propertyId)
    .collection('holds')
    .where('status', '==', 'active')
    .where('expiresAt', '<=', nowTs)
    .get();

  let expiredCount = 0;
  for (const doc of expiredSnap.docs) {
    const ok = await expireSingleHold(input.propertyId, doc.id, staff.uid);
    if (ok) expiredCount++;
  }

  return { expiredCount };
});

export const expireHolds = onSchedule('every 5 minutes', async () => {
  const nowTs = Timestamp.now();
  const propsSnap = await db.collection('properties').get();

  for (const propDoc of propsSnap.docs) {
    const expiredSnap = await propDoc.ref
      .collection('holds')
      .where('status', '==', 'active')
      .where('expiresAt', '<=', nowTs)
      .get();

    for (const holdDoc of expiredSnap.docs) {
      await expireSingleHold(propDoc.id, holdDoc.id, 'scheduler');
    }
  }
});
