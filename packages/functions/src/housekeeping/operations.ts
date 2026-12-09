import {
  AssignHousekeeperRoomsSchema,
  ClearRoomMaintenanceBlockSchema,
  SetRoomMaintenanceBlockSchema,
  availabilityDocId,
  roomScheduleDocId,
  type AssignHousekeeperRoomsResponse,
  type ClearRoomMaintenanceBlockResponse,
  type PropertyDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type RoomScheduleDoc,
  type SetRoomMaintenanceBlockResponse,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import {
  assertBusinessDayNotLocked,
  auditDayRef,
  checkIdempotencySnap,
  computeNightsOrThrow,
  computeRequestHash,
  loadCategoryRateRules,
  parseSchema,
  quoteStayNightsCentavos,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

function resolveCategoryRoomCount(cat: RoomCategoryDoc | undefined): number {
  if (!cat) return 0;
  return typeof cat.physicalRoomCount === 'number' ? cat.physicalRoomCount : 0;
}

/**
 * Atomically assigns or unassigns a list of physical rooms to a housekeeper UID.
 * Restricted to front_desk, admin, and owner.
 */
export const assignHousekeeperRooms = onCall(async (request): Promise<AssignHousekeeperRoomsResponse> => {
  const parsed = parseSchema(AssignHousekeeperRoomsSchema, request.data);
  const caller = requireStaff(request, ['front_desk', 'admin', 'owner'], parsed.propertyId);

  const uniqueRoomIds = [...new Set(parsed.roomIds)].sort();
  const propRef = db.collection('properties').doc(parsed.propertyId);
  const idemKey = parsed.idempotencyKey ? `hk_assign_${parsed.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'assignHousekeeperRooms',
    propertyId: parsed.propertyId,
    roomIds: uniqueRoomIds,
    housekeeperUid: parsed.housekeeperUid,
  });

  return db.runTransaction(async (tx) => {
    const roomRefs = uniqueRoomIds.map((roomId) => propRef.collection('rooms').doc(roomId));
    const readRefs: DocumentReference[] = idemRef ? [idemRef, ...roomRefs] : roomRefs;
    const snaps = await txGetAllSorted(tx, readRefs);

    if (idemRef) {
      const cached = checkIdempotencySnap<AssignHousekeeperRoomsResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }

    for (const roomRef of roomRefs) {
      const snap = snaps.get(roomRef.path);
      if (!snap?.exists) {
        throw new HttpsError('not-found', `Room ${roomRef.id} does not exist.`);
      }
    }

    for (const roomRef of roomRefs) {
      tx.update(roomRef, {
        assignedHousekeeperUid: parsed.housekeeperUid,
        housekeepingUpdatedBy: caller.uid,
        housekeepingUpdatedAt: FieldValue.serverTimestamp(),
      });
    }

    const response: AssignHousekeeperRoomsResponse = {
      updatedRoomIds: uniqueRoomIds,
      housekeeperUid: parsed.housekeeperUid,
    };

    writeAuditLog(tx, parsed.propertyId, {
      actorUid: caller.uid,
      actorRole: caller.role,
      action: 'housekeeping.rooms_assigned',
      targetPath: `properties/${parsed.propertyId}/rooms`,
      metadata: {
        roomIds: uniqueRoomIds.join(','),
        count: uniqueRoomIds.length,
        housekeeperUid: parsed.housekeeperUid,
      },
    });

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: caller.uid,
        operation: 'assignHousekeeperRooms',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});

/**
 * Places a physical room out_of_order over [checkIn, checkOut), locking roomSchedules
 * and decrementing sellable availability.physicalRooms atomically so online/walk-in bookings
 * never double-sell a blocked room. Restricted to front_desk, admin, and owner.
 */
export const setRoomMaintenanceBlock = onCall(async (request): Promise<SetRoomMaintenanceBlockResponse> => {
  const parsed = parseSchema(SetRoomMaintenanceBlockSchema, request.data);
  const caller = requireStaff(request, ['front_desk', 'admin', 'owner'], parsed.propertyId);
  const nights = computeNightsOrThrow(parsed.checkIn, parsed.checkOut);

  const propRef = db.collection('properties').doc(parsed.propertyId);
  const roomRef = propRef.collection('rooms').doc(parsed.roomId);
  const idemKey = parsed.idempotencyKey ? `ooo_set_${parsed.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'setRoomMaintenanceBlock',
    propertyId: parsed.propertyId,
    roomId: parsed.roomId,
    checkIn: parsed.checkIn,
    checkOut: parsed.checkOut,
    notes: parsed.notes ?? null,
  });
  const scheduleRefs = nights.map((dateKey) =>
    propRef.collection('roomSchedules').doc(roomScheduleDocId(parsed.roomId, dateKey)),
  );

  const [prePropSnap, preRoomSnap] = await Promise.all([propRef.get(), roomRef.get()]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property ${parsed.propertyId} does not exist.`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preCategoryId = preRoomSnap.exists ? (preRoomSnap.data() as RoomDoc).categoryId : null;
  const preCategoryRules = preCategoryId
    ? await loadCategoryRateRules(parsed.propertyId, preCategoryId)
    : [];
  const catRef = preCategoryId ? propRef.collection('roomCategories').doc(preCategoryId) : null;
  const availRefs = preCategoryId
    ? nights.map((dateKey) =>
        propRef.collection('availability').doc(availabilityDocId(preCategoryId, dateKey)),
      )
    : [];

  return db.runTransaction(async (tx) => {
    const readRefs: DocumentReference[] = [
      propRef,
      auditDayRef(propRef, preBusinessDate),
      auditDayRef(propRef, parsed.checkIn),
      roomRef,
      ...(catRef ? [catRef] : []),
      ...scheduleRefs,
      ...availRefs,
      ...(idemRef ? [idemRef] : []),
    ];
    const snaps = await txGetAllSorted(tx, readRefs);

    if (idemRef) {
      const cached = checkIdempotencySnap<SetRoomMaintenanceBlockResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }

    const propSnap = snaps.get(propRef.path);
    if (!propSnap?.exists) {
      throw new HttpsError('not-found', `Property ${parsed.propertyId} does not exist.`);
    }
    const property = propSnap.data() as PropertyDoc;
    if (property.businessDate !== preBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry setRoomMaintenanceBlock.',
      );
    }
    await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);
    await assertBusinessDayNotLocked(tx, propRef, parsed.checkIn, snaps);
    if (parsed.checkIn < property.businessDate) {
      throw new HttpsError(
        'invalid-argument',
        `Maintenance block start (${parsed.checkIn}) cannot be before business date (${property.businessDate}).`,
      );
    }

    const roomSnap = snaps.get(roomRef.path);
    if (!roomSnap?.exists) {
      throw new HttpsError('not-found', `Room ${parsed.roomId} does not exist.`);
    }
    const room = roomSnap.data() as RoomDoc;
    if (room.categoryId !== preCategoryId || !catRef) {
      throw new HttpsError(
        'aborted',
        'Room category changed concurrently; please retry setRoomMaintenanceBlock.',
      );
    }

    // Ensure no booking or hold occupies any target night
    for (const [i, dateKey] of nights.entries()) {
      const schedRef = scheduleRefs[i];
      if (!schedRef) continue;
      const schedSnap = snaps.get(schedRef.path);
      if (schedSnap?.exists) {
        const sched = schedSnap.data() as RoomScheduleDoc;
        if (sched.lockType !== 'out_of_order') {
          throw new HttpsError(
            'failed-precondition',
            `Room ${room.roomNumber} has an active ${sched.lockType} on ${dateKey} and cannot be placed out of order.`,
          );
        }
      }
    }

    const catSnap = snaps.get(catRef.path);
    if (!catSnap?.exists) {
      throw new HttpsError('not-found', `Category ${room.categoryId} does not exist.`);
    }
    const category = catSnap.data() as RoomCategoryDoc;
    const totalPhysical = resolveCategoryRoomCount(category);

    const hasMissingAvail = availRefs.some((ref) => !snaps.get(ref.path)?.exists);
    const fallbackRates = hasMissingAvail
      ? quoteStayNightsCentavos(category.baseRateCentavos, nights, preCategoryRules).nightlyRates
      : [];

    for (const [i, dateKey] of nights.entries()) {
      const schedRef = scheduleRefs[i];
      const availRef = availRefs[i];
      if (!schedRef || !availRef) continue;
      const schedSnap = snaps.get(schedRef.path);
      const alreadyBlocked =
        schedSnap?.exists &&
        (schedSnap.data() as RoomScheduleDoc).lockType === 'out_of_order';

      if (!alreadyBlocked) {
        const availSnap = snaps.get(availRef.path);
        if (availSnap?.exists) {
          const avail = availSnap.data() as {
            physicalRooms: number;
            overbookingBuffer: number;
            sold: number;
            activeHolds: number;
          };
          const nextPhysical = avail.physicalRooms - 1;
          const cap = nextPhysical + (avail.overbookingBuffer ?? 0);
          if (nextPhysical < 0 || (avail.sold ?? 0) + (avail.activeHolds ?? 0) > cap) {
            throw new HttpsError(
              'failed-precondition',
              `Category ${room.categoryId} requires this room for committed bookings/holds on ${dateKey}.`,
            );
          }
          tx.update(availRef, { physicalRooms: nextPhysical });
        } else {
          const nextPhysical = Math.max(0, totalPhysical - 1);
          tx.set(availRef, {
            categoryId: room.categoryId,
            dateKey,
            physicalRooms: nextPhysical,
            overbookingBuffer: property.overbookingBuffer ?? 0,
            sold: 0,
            activeHolds: 0,
            rateCentavos: fallbackRates[i] ?? category.baseRateCentavos,
          });
        }
      }

      tx.set(schedRef, {
        roomId: parsed.roomId,
        dateKey,
        categoryId: room.categoryId,
        lockType: 'out_of_order',
        bookingId: null,
        holdId: null,
        status: 'blocked',
      });
    }

    tx.update(roomRef, {
      housekeepingStatus: 'out_of_order',
      housekeepingUpdatedBy: caller.uid,
      housekeepingUpdatedAt: FieldValue.serverTimestamp(),
      ...(parsed.notes !== undefined ? { notes: parsed.notes } : {}),
    });

    const response: SetRoomMaintenanceBlockResponse = {
      roomId: parsed.roomId,
      nightsBlocked: nights.length,
    };

    writeAuditLog(tx, parsed.propertyId, {
      actorUid: caller.uid,
      actorRole: caller.role,
      action: 'housekeeping.maintenance_blocked',
      targetPath: `properties/${parsed.propertyId}/rooms/${parsed.roomId}`,
      metadata: {
        roomId: parsed.roomId,
        roomNumber: room.roomNumber,
        checkIn: parsed.checkIn,
        checkOut: parsed.checkOut,
        nightsBlocked: nights.length,
        notes: parsed.notes ?? null,
      },
    });

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: caller.uid,
        operation: 'setRoomMaintenanceBlock',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});

/**
 * Clears out_of_order status and deletes active out_of_order roomSchedules locks for a room,
 * returning it to `targetStatus` (defaults to 'dirty') and restoring sellable availability.
 * Restricted to front_desk, admin, and owner.
 */
export const clearRoomMaintenanceBlock = onCall(async (request): Promise<ClearRoomMaintenanceBlockResponse> => {
  const parsed = parseSchema(ClearRoomMaintenanceBlockSchema, request.data);
  const caller = requireStaff(request, ['front_desk', 'admin', 'owner'], parsed.propertyId);
  const targetStatus = parsed.targetStatus ?? 'dirty';

  const propRef = db.collection('properties').doc(parsed.propertyId);
  const roomRef = propRef.collection('rooms').doc(parsed.roomId);
  const idemKey = parsed.idempotencyKey ? `ooo_clear_${parsed.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'clearRoomMaintenanceBlock',
    propertyId: parsed.propertyId,
    roomId: parsed.roomId,
    targetStatus,
  });
  const schedulesQuery = propRef
    .collection('roomSchedules')
    .where('roomId', '==', parsed.roomId);

  const [preRoomSnap, preSchedSnap] = await Promise.all([
    roomRef.get(),
    schedulesQuery.get(),
  ]);
  const preCategoryId = preRoomSnap.exists ? (preRoomSnap.data() as RoomDoc).categoryId : null;
  const preBlockedDocs = preSchedSnap.docs.filter((doc) => {
    const data = doc.data() as RoomScheduleDoc;
    return data.lockType === 'out_of_order' && data.status === 'blocked';
  });
  const blockedRefs = preBlockedDocs.map((doc) => doc.ref);
  const catRef = preCategoryId ? propRef.collection('roomCategories').doc(preCategoryId) : null;
  const availRefs = preCategoryId
    ? preBlockedDocs.map((doc) => {
        const data = doc.data() as RoomScheduleDoc;
        return propRef
          .collection('availability')
          .doc(availabilityDocId(preCategoryId, data.dateKey));
      })
    : [];

  return db.runTransaction(async (tx) => {
    const readRefs: DocumentReference[] = [
      ...(idemRef ? [idemRef] : []),
      roomRef,
      ...(catRef ? [catRef] : []),
      ...blockedRefs,
      ...availRefs,
    ];
    const snaps = await txGetAllSorted(tx, readRefs);

    if (idemRef) {
      const cached = checkIdempotencySnap<ClearRoomMaintenanceBlockResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }

    const roomSnap = snaps.get(roomRef.path);
    if (!roomSnap?.exists) {
      throw new HttpsError('not-found', `Room ${parsed.roomId} does not exist.`);
    }
    const room = roomSnap.data() as RoomDoc;
    if (room.categoryId !== preCategoryId || !catRef) {
      throw new HttpsError(
        'aborted',
        'Room category changed concurrently; please retry clearRoomMaintenanceBlock.',
      );
    }
    if (room.housekeepingStatus !== 'out_of_order') {
      throw new HttpsError(
        'failed-precondition',
        `Room ${room.roomNumber} is not currently out of order.`,
      );
    }

    const catData = snaps.get(catRef.path)?.data() as RoomCategoryDoc | undefined;
    const categoryMaxRooms = resolveCategoryRoomCount(catData);
    let clearedNights = 0;

    for (const [i, blockedRef] of blockedRefs.entries()) {
      const bSnap = snaps.get(blockedRef.path);
      if (!bSnap?.exists) continue;
      const bData = bSnap.data() as RoomScheduleDoc;
      if (bData.lockType !== 'out_of_order' || bData.status !== 'blocked') {
        continue;
      }
      tx.delete(blockedRef);
      clearedNights += 1;
      const availRef = availRefs[i];
      if (!availRef) continue;
      const availSnap = snaps.get(availRef.path);
      if (availSnap?.exists) {
        const currentPhysical = (availSnap.data()?.physicalRooms as number | undefined) ?? 0;
        const cap = categoryMaxRooms > 0 ? categoryMaxRooms : currentPhysical + 1;
        if (currentPhysical < cap) {
          tx.update(availRef, { physicalRooms: currentPhysical + 1 });
        }
      }
    }

    tx.update(roomRef, {
      housekeepingStatus: targetStatus,
      housekeepingUpdatedBy: caller.uid,
      housekeepingUpdatedAt: FieldValue.serverTimestamp(),
      notes: '',
    });

    const response: ClearRoomMaintenanceBlockResponse = {
      roomId: parsed.roomId,
      housekeepingStatus: targetStatus,
    };

    writeAuditLog(tx, parsed.propertyId, {
      actorUid: caller.uid,
      actorRole: caller.role,
      action: 'housekeeping.maintenance_cleared',
      targetPath: `properties/${parsed.propertyId}/rooms/${parsed.roomId}`,
      metadata: {
        roomId: parsed.roomId,
        roomNumber: room.roomNumber,
        targetStatus,
        clearedNights,
      },
    });

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: caller.uid,
        operation: 'clearRoomMaintenanceBlock',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});
