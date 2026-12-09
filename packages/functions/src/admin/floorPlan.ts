import {
  addDays,
  availabilityDocId,
  SaveFloorPlanSchema,
  type AvailabilityDoc,
  type PropertyDoc,
  type RateCalendarDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type RoomScheduleDoc,
  type SaveFloorPlanResponse,
} from '@hms/domain';
import { resolveNightlyRateCentavos, type RateRule } from '@hms/revenue';
import type { DocumentReference } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { materializePropertyAvailability } from '../scheduled/rollover';
import { parseSchema, txGetAllSorted, writeAuditLog } from '../transactions/slotLock';

const NEAR_TERM_HORIZON_DAYS = 45;
const NEAR_TERM_CREATE_DAYS = 14;
const FULL_HORIZON_DAYS = 365;
const TX_WRITE_SAFE_LIMIT = 480;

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

  const [prePropSnap, allRoomsSnap, categoriesSnap, rateCalendarsSnap] = await Promise.all([
    propRef.get(),
    propRef.collection('rooms').get(),
    propRef.collection('roomCategories').get(),
    propRef.collection('rateCalendars').get(),
  ]);

  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  const preProp = prePropSnap.data() as PropertyDoc;

  const existingRoomsById = new Map<string, RoomDoc>();
  const existingFloorRoomIds: string[] = [];
  for (const doc of allRoomsSnap.docs) {
    const room = { ...(doc.data() as RoomDoc), id: doc.id };
    existingRoomsById.set(doc.id, room);
    if (room.floorId === input.floorId) {
      existingFloorRoomIds.push(doc.id);
    }
  }

  const removedRoomIds = existingFloorRoomIds.filter((id) => !seenRoomIds.has(id));

  const categoriesById = new Map<string, RoomCategoryDoc>();
  for (const doc of categoriesSnap.docs) {
    const cat = doc.data() as RoomCategoryDoc;
    categoriesById.set(doc.id, { ...cat, id: cat.id ?? doc.id });
  }

  const rulesByCat = new Map<string, RateRule[]>();
  for (const doc of rateCalendarsSnap.docs) {
    const data = doc.data() as RateCalendarDoc;
    const rule: RateRule = {
      id: data.id ?? doc.id,
      categoryId: data.categoryId,
      name: data.name,
      startDate: data.startDate,
      endDate: data.endDate,
      daysOfWeek: data.daysOfWeek,
      rateCentavos: data.rateCentavos,
      multiplierBps: data.multiplierBps,
      priority: data.priority,
    };
    const list = rulesByCat.get(data.categoryId) ?? [];
    list.push(rule);
    rulesByCat.set(data.categoryId, list);
  }

  const preCategoryCounts = new Map<string, number>();
  const postSaveRoomCategory = new Map<string, string>();
  for (const [id, r] of existingRoomsById.entries()) {
    preCategoryCounts.set(r.categoryId, (preCategoryCounts.get(r.categoryId) ?? 0) + 1);
    if (r.floorId !== input.floorId) {
      postSaveRoomCategory.set(id, r.categoryId);
    }
  }
  for (const box of input.rooms) {
    postSaveRoomCategory.set(box.roomId, box.categoryId);
  }

  const postCategoryCounts = new Map<string, number>();
  for (const catId of postSaveRoomCategory.values()) {
    postCategoryCounts.set(catId, (postCategoryCounts.get(catId) ?? 0) + 1);
  }

  const affectedCatSet = new Set<string>();
  for (const removedId of removedRoomIds) {
    const oldRoom = existingRoomsById.get(removedId);
    if (oldRoom) {
      affectedCatSet.add(oldRoom.categoryId);
    }
  }
  for (const box of input.rooms) {
    const existing = existingRoomsById.get(box.roomId);
    if (!existing) {
      affectedCatSet.add(box.categoryId);
    } else if (existing.categoryId !== box.categoryId) {
      affectedCatSet.add(existing.categoryId);
      affectedCatSet.add(box.categoryId);
    }
  }
  for (const catId of new Set([...preCategoryCounts.keys(), ...postCategoryCounts.keys()])) {
    if ((preCategoryCounts.get(catId) ?? 0) !== (postCategoryCounts.get(catId) ?? 0)) {
      affectedCatSet.add(catId);
    }
  }

  const affectedCategoryIds = [...affectedCatSet].sort();

  // Budget near-term availability writes inside the transaction so total writes + transforms stay strictly < 500.
  const baseTxOps =
    1 +
    input.rooms.length * 2 +
    removedRoomIds.length +
    affectedCategoryIds.length +
    2;
  const remainingBudget = Math.max(0, TX_WRITE_SAFE_LIMIT - baseTxOps);
  const nearTermHorizon =
    affectedCategoryIds.length > 0
      ? Math.min(NEAR_TERM_HORIZON_DAYS, Math.floor(remainingBudget / affectedCategoryIds.length))
      : 0;
  const nearTermEnd = addDays(preProp.businessDate, nearTermHorizon);

  // Query active/future roomSchedules >= businessDate using single-field dateKey index
  const activeSchedulesSnap =
    removedRoomIds.length > 0 || nearTermHorizon > 0
      ? await propRef
          .collection('roomSchedules')
          .where('dateKey', '>=', preProp.businessDate)
          .get()
      : null;

  const removedRoomScheduleRefs: DocumentReference[] = [];
  const oooScheduleRefs: DocumentReference[] = [];
  if (activeSchedulesSnap) {
    const removedSet = new Set(removedRoomIds);
    for (const doc of activeSchedulesSnap.docs) {
      const data = doc.data() as Partial<RoomScheduleDoc>;
      const roomId = data.roomId;
      if (roomId && removedSet.has(roomId)) {
        removedRoomScheduleRefs.push(doc.ref);
      }
      if (
        nearTermHorizon > 0 &&
        data.lockType === 'out_of_order' &&
        typeof data.dateKey === 'string' &&
        data.dateKey >= preProp.businessDate &&
        data.dateKey < nearTermEnd &&
        typeof data.categoryId === 'string' &&
        affectedCatSet.has(data.categoryId)
      ) {
        oooScheduleRefs.push(doc.ref);
      }
    }
  }

  const nearTermDates: string[] = [];
  for (let offset = 0; offset < nearTermHorizon; offset++) {
    nearTermDates.push(addDays(preProp.businessDate, offset));
  }

  const affectedCatRefs = affectedCategoryIds.map((catId) =>
    propRef.collection('roomCategories').doc(catId),
  );
  const nearTermAvailRefs: DocumentReference[] = [];
  for (const catId of affectedCategoryIds) {
    for (const dateKey of nearTermDates) {
      nearTermAvailRefs.push(
        propRef.collection('availability').doc(availabilityDocId(catId, dateKey)),
      );
    }
  }

  await db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      propRef,
      floorRef,
      ...input.rooms.map((r) => propRef.collection('rooms').doc(r.roomId)),
      ...removedRoomIds.map((id) => propRef.collection('rooms').doc(id)),
      ...removedRoomScheduleRefs,
      ...oooScheduleRefs,
      ...affectedCatRefs,
      ...nearTermAvailRefs,
    ];

    const snaps = await txGetAllSorted(tx, refsToRead);
    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const prop = propSnap.data() as PropertyDoc;
    if (prop.businessDate !== preProp.businessDate) {
      throw new HttpsError(
        'aborted',
        'Property businessDate changed during floor plan save; please retry',
      );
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

    const oooCounts = new Map<string, number>();
    for (const oooRef of oooScheduleRefs) {
      const oooSnap = snaps.get(oooRef.path);
      if (!oooSnap?.exists) continue;
      const sched = oooSnap.data() as RoomScheduleDoc;
      if (sched.lockType !== 'out_of_order') continue;
      const key = availabilityDocId(sched.categoryId, sched.dateKey);
      oooCounts.set(key, (oooCounts.get(key) ?? 0) + 1);
    }

    type AvailWrite =
      | { kind: 'update'; ref: DocumentReference; physicalRooms: number }
      | { kind: 'set'; ref: DocumentReference; data: AvailabilityDoc };
    const availWrites: AvailWrite[] = [];

    for (const catId of affectedCategoryIds) {
      const newCount = postCategoryCounts.get(catId) ?? 0;
      const catRef = propRef.collection('roomCategories').doc(catId);
      const catSnap = snaps.get(catRef.path);
      const catData = catSnap?.exists
        ? ({ ...(catSnap.data() as RoomCategoryDoc), id: catId })
        : categoriesById.get(catId);
      const catRules = rulesByCat.get(catId) ?? [];

      for (let offset = 0; offset < nearTermDates.length; offset++) {
        const dateKey = nearTermDates[offset]!;
        const availId = availabilityDocId(catId, dateKey);
        const availRef = propRef.collection('availability').doc(availId);
        const availSnap = snaps.get(availRef.path);
        const oooCountOnDate = oooCounts.get(availId) ?? 0;
        const nextPhysical = Math.max(0, newCount - oooCountOnDate);

        if (availSnap?.exists) {
          const avail = availSnap.data() as AvailabilityDoc;
          const sold = Number(avail.sold ?? 0);
          const activeHolds = Number(avail.activeHolds ?? 0);
          const overbookingBuffer = Number(
            avail.overbookingBuffer ?? prop.overbookingBuffer ?? 0,
          );
          if (sold + activeHolds > nextPhysical + overbookingBuffer) {
            throw new HttpsError(
              'failed-precondition',
              `Cannot reduce inventory for category '${catId}' on ${dateKey}: ${sold + activeHolds} committed exceeds capacity ${nextPhysical + overbookingBuffer}`,
            );
          }
          if (avail.physicalRooms !== nextPhysical) {
            availWrites.push({ kind: 'update', ref: availRef, physicalRooms: nextPhysical });
          }
        } else if (offset < NEAR_TERM_CREATE_DAYS && catData) {
          const rateCentavos = resolveNightlyRateCentavos({
            baseRateCentavos: catData.baseRateCentavos,
            dateKey,
            rules: catRules,
          });
          availWrites.push({
            kind: 'set',
            ref: availRef,
            data: {
              categoryId: catId,
              dateKey,
              physicalRooms: nextPhysical,
              overbookingBuffer: prop.overbookingBuffer ?? 0,
              sold: 0,
              activeHolds: 0,
              rateCentavos,
            },
          });
        }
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

    for (const catId of affectedCategoryIds) {
      const catRef = propRef.collection('roomCategories').doc(catId);
      if (snaps.get(catRef.path)?.exists) {
        tx.update(catRef, {
          physicalRoomCount: postCategoryCounts.get(catId) ?? 0,
        });
      }
    }

    for (const op of availWrites) {
      if (op.kind === 'update') {
        tx.update(op.ref, { physicalRooms: op.physicalRooms });
      } else {
        tx.set(op.ref, op.data);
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
        affectedCategories: affectedCategoryIds.join(','),
      },
    });
  });

  if (affectedCategoryIds.length > 0 && nearTermHorizon < FULL_HORIZON_DAYS) {
    await materializePropertyAvailability({
      propertyId: input.propertyId,
      startDate: addDays(preProp.businessDate, nearTermHorizon),
      horizonDays: FULL_HORIZON_DAYS - nearTermHorizon,
      categoryIds: affectedCategoryIds,
    });
  }

  return {
    floorId: input.floorId,
    roomCount: input.rooms.length,
  };
});
