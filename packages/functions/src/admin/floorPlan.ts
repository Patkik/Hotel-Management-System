import {
  SaveFloorPlanSchema,
  type PropertyDoc,
  type RoomDoc,
  type SaveFloorPlanResponse,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { parseSchema, txGetAllSorted, writeAuditLog } from '../transactions/slotLock';

export const saveFloorPlan = onCall(async (request): Promise<SaveFloorPlanResponse> => {
  const input = parseSchema(SaveFloorPlanSchema, request.data);
  const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

  const seenRoomIds = new Set<string>();
  const seenRoomNumbers = new Set<string>();
  for (const r of input.rooms) {
    if (seenRoomIds.has(r.roomId)) {
      throw new HttpsError('invalid-argument', `Duplicate roomId '${r.roomId}' in floor plan`);
    }
    if (seenRoomNumbers.has(r.roomNumber)) {
      throw new HttpsError(
        'invalid-argument',
        `Duplicate roomNumber '${r.roomNumber}' in floor plan`,
      );
    }
    seenRoomIds.add(r.roomId);
    seenRoomNumbers.add(r.roomNumber);
  }

  const propRef = db.collection('properties').doc(input.propertyId);
  const floorRef = propRef.collection('floors').doc(input.floorId);

  const [existingFloorRoomsSnap, prePropSnap] = await Promise.all([
    propRef.collection('rooms').where('floorId', '==', input.floorId).get(),
    propRef.get(),
  ]);

  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  const preProp = prePropSnap.data() as PropertyDoc;
  const removedRoomIds = existingFloorRoomsSnap.docs
    .map((d) => d.id)
    .filter((id) => !seenRoomIds.has(id));

  // Query active/future roomSchedules >= businessDate using single-field dateKey index
  const activeSchedulesSnap =
    removedRoomIds.length > 0
      ? await propRef
          .collection('roomSchedules')
          .where('dateKey', '>=', preProp.businessDate)
          .get()
      : null;

  const removedRoomScheduleRefs: DocumentReference[] = [];
  if (activeSchedulesSnap) {
    const removedSet = new Set(removedRoomIds);
    for (const doc of activeSchedulesSnap.docs) {
      const roomId = doc.data()?.roomId as string | undefined;
      if (roomId && removedSet.has(roomId)) {
        removedRoomScheduleRefs.push(doc.ref);
      }
    }
  }

  await db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      propRef,
      floorRef,
      ...input.rooms.map((r) => propRef.collection('rooms').doc(r.roomId)),
      ...removedRoomIds.map((id) => propRef.collection('rooms').doc(id)),
      ...removedRoomScheduleRefs,
    ];

    const snaps = await txGetAllSorted(tx, refsToRead);
    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }

    for (const schedRef of removedRoomScheduleRefs) {
      const schedSnap = snaps.get(schedRef.path);
      if (schedSnap?.exists) {
        const roomId = String(schedSnap.data()?.roomId ?? '');
        const dateKey = String(schedSnap.data()?.dateKey ?? '');
        throw new HttpsError(
          'failed-precondition',
          `Cannot remove room '${roomId}' because it has an active schedule on ${dateKey}`,
        );
      }
    }

    tx.set(floorRef, {
      id: input.floorId,
      floorNumber: input.floorNumber,
      name: input.name,
      gridWidth: input.gridWidth,
      gridHeight: input.gridHeight,
      gridSize: input.gridSize,
      rooms: input.rooms,
      elements: input.elements,
    });

    for (const box of input.rooms) {
      const roomRef = propRef.collection('rooms').doc(box.roomId);
      const roomSnap = snaps.get(roomRef.path);
      if (roomSnap?.exists) {
        const existing = roomSnap.data() as RoomDoc;
        tx.update(roomRef, {
          roomNumber: box.roomNumber,
          floorId: input.floorId,
          floorNumber: input.floorNumber,
          categoryId: box.categoryId,
          placementTags: box.placementTags,
          // Preserve operational housekeeping state
          housekeepingStatus: existing.housekeepingStatus,
        });
      } else {
        tx.set(roomRef, {
          id: box.roomId,
          roomNumber: box.roomNumber,
          floorId: input.floorId,
          floorNumber: input.floorNumber,
          categoryId: box.categoryId,
          housekeepingStatus: 'ready',
          placementTags: box.placementTags,
          assignedHousekeeperUid: null,
          housekeepingUpdatedBy: staff.uid,
          housekeepingUpdatedAt: FieldValue.serverTimestamp(),
          notes: '',
        });
      }
    }

    for (const removedId of removedRoomIds) {
      const roomRef = propRef.collection('rooms').doc(removedId);
      if (snaps.get(roomRef.path)?.exists) {
        tx.delete(roomRef);
      }
    }

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'floor_plan.saved',
      targetPath: floorRef.path,
      metadata: {
        floorId: input.floorId,
        roomCount: input.rooms.length,
        removedCount: removedRoomIds.length,
      },
    });
  });

  return {
    floorId: input.floorId,
    roomCount: input.rooms.length,
  };
});
