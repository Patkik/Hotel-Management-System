import crypto from 'node:crypto';
import {
  AdvanceWorkOrderStatusSchema,
  AutoBalanceHousekeepingSchema,
  ClaimLostFoundItemSchema,
  CreateLostFoundItemSchema,
  CreateWorkOrderSchema,
  InspectHousekeepingRoomSchema,
  transitionWorkOrder,
  type AdvanceWorkOrderStatusResponse,
  type AutoBalanceHousekeepingResponse,
  type ClaimLostFoundItemResponse,
  type CreateLostFoundItemResponse,
  type CreateWorkOrderResponse,
  type InspectHousekeepingRoomResponse,
  type LostFoundItemDoc,
  type RoomDoc,
  type WorkOrderDoc,
} from '@hms/domain';
import { balanceHousekeepingWorkloads } from '@hms/revenue';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import {
  checkIdempotencySnap,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

function defaultCreditMinutesForCategory(categoryId: string): number {
  if (categoryId.includes('suite')) return 45;
  if (categoryId.includes('deluxe')) return 35;
  return 25;
}

export const inspectHousekeepingRoom = onCall(
  async (request): Promise<InspectHousekeepingRoomResponse> => {
    const input = parseSchema(InspectHousekeepingRoomSchema, request.data);
    // Supervisor QA inspection strictly restricted to front_desk, admin, and owner.
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const roomRef = propRef.collection('rooms').doc(input.roomId);

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [roomRef]);
      const roomSnap = snaps.get(roomRef.path)!;
      if (!roomSnap.exists) {
        throw new HttpsError('not-found', `Room '${input.roomId}' not found`);
      }
      const room = roomSnap.data() as RoomDoc;
      if (room.housekeepingStatus === 'out_of_order') {
        throw new HttpsError(
          'failed-precondition',
          `Room ${room.roomNumber} is out_of_order and cannot be QA inspected`,
        );
      }

      const nextStatus: 'ready' | 'dirty' = input.approved ? 'ready' : 'dirty';
      const nextNotes = input.notes
        ? `[QA ${input.approved ? 'PASS' : 'RECLEAN'}] ${input.notes}`
        : room.notes;

      tx.update(roomRef, {
        housekeepingStatus: nextStatus,
        inspectionPending: false,
        inspectedByUid: staff.uid,
        inspectedAt: FieldValue.serverTimestamp(),
        housekeepingUpdatedBy: staff.uid,
        housekeepingUpdatedAt: FieldValue.serverTimestamp(),
        notes: nextNotes,
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: input.approved ? 'housekeeping.qa_approved' : 'housekeeping.qa_rejected',
        targetPath: roomRef.path,
        metadata: {
          roomNumber: room.roomNumber,
          approved: input.approved,
          nextStatus,
        },
      });

      return {
        roomId: room.id,
        housekeepingStatus: nextStatus,
        inspectionPending: false,
      };
    });
  },
);

export const autoBalanceHousekeeping = onCall(
  async (request): Promise<AutoBalanceHousekeepingResponse> => {
    const input = parseSchema(AutoBalanceHousekeepingSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const roomsSnap = await propRef.collection('rooms').get();

    const targetRooms = roomsSnap.docs
      .map((d) => d.data() as RoomDoc)
      .filter((r) => r.housekeepingStatus === 'dirty' || r.housekeepingStatus === 'cleaning');

    const balanced = balanceHousekeepingWorkloads({
      housekeeperUids: input.housekeeperUids,
      tasks: targetRooms.map((r) => ({
        roomId: r.id,
        floorNumber: r.floorNumber,
        creditMinutes: r.cleaningCreditMinutes ?? defaultCreditMinutesForCategory(r.categoryId),
      })),
    });

    const roomAssignmentMap = new Map<string, { housekeeperUid: string; creditMinutes: number }>();
    const roomsByHousekeeper = new Map<string, string[]>();
    for (const uid of input.housekeeperUids) {
      roomsByHousekeeper.set(uid, []);
    }
    for (const assignment of balanced.assignments) {
      roomAssignmentMap.set(assignment.roomId, {
        housekeeperUid: assignment.housekeeperUid,
        creditMinutes: assignment.creditMinutes,
      });
      const list = roomsByHousekeeper.get(assignment.housekeeperUid) ?? [];
      list.push(assignment.roomId);
      roomsByHousekeeper.set(assignment.housekeeperUid, list);
    }

    const roomRefs = [...roomAssignmentMap.keys()].map((id) => propRef.collection('rooms').doc(id));

    await db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, roomRefs);
      for (const rRef of roomRefs) {
        if (!snaps.get(rRef.path)?.exists) continue;
        const plan = roomAssignmentMap.get(rRef.id)!;
        tx.update(rRef, {
          assignedHousekeeperUid: plan.housekeeperUid,
          cleaningCreditMinutes: plan.creditMinutes,
          housekeepingUpdatedBy: staff.uid,
          housekeepingUpdatedAt: FieldValue.serverTimestamp(),
        });
      }
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'housekeeping.workloads_auto_balanced',
        targetPath: `properties/${input.propertyId}/rooms`,
        metadata: {
          housekeeperCount: input.housekeeperUids.length,
          assignedRoomsCount: roomRefs.length,
        },
      });
    });

    return {
      assignments: [...roomsByHousekeeper.entries()].map(([housekeeperUid, roomIds]) => ({
        housekeeperUid,
        roomIds,
        totalCreditMinutes: balanced.loadByHousekeeper[housekeeperUid] ?? 0,
      })),
      unassignedRoomCount: Math.max(0, targetRooms.length - roomRefs.length),
    };
  },
);

export const createWorkOrder = onCall(async (request): Promise<CreateWorkOrderResponse> => {
  const input = parseSchema(CreateWorkOrderSchema, request.data);
  const staff = requireStaff(
    request,
    ['housekeeping', 'front_desk', 'admin', 'owner'],
    input.propertyId,
  );

  const propRef = db.collection('properties').doc(input.propertyId);
  const woRef = propRef.collection('workOrders').doc();
  const roomRef = input.roomId ? propRef.collection('rooms').doc(input.roomId) : null;
  const idemKey = `wo_create_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);
  const requestHash = computeRequestHash({
    operation: 'createWorkOrder',
    propertyId: input.propertyId,
    roomId: input.roomId ?? null,
    title: input.title,
    priority: input.priority,
  });

  return db.runTransaction(async (tx) => {
    const refs: DocumentReference[] = [idemRef, propRef];
    if (roomRef) refs.push(roomRef);
    const snaps = await txGetAllSorted(tx, refs);

    const cached = checkIdempotencySnap<CreateWorkOrderResponse>(
      snaps.get(idemRef.path)!,
      requestHash,
    );
    if (cached) return cached;

    if (!snaps.get(propRef.path)?.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }

    let roomNumber: string | null = null;
    let outOfOrderTriggered = false;
    if (roomRef) {
      const rSnap = snaps.get(roomRef.path)!;
      if (!rSnap.exists) {
        throw new HttpsError('not-found', `Room '${input.roomId}' not found`);
      }
      const room = rSnap.data() as RoomDoc;
      roomNumber = room.roomNumber;
      if (input.markRoomOutOfOrder && room.housekeepingStatus !== 'out_of_order') {
        tx.update(roomRef, {
          housekeepingStatus: 'out_of_order',
          notes: `[WO] ${input.title}`,
          housekeepingUpdatedBy: staff.uid,
          housekeepingUpdatedAt: FieldValue.serverTimestamp(),
        });
        outOfOrderTriggered = true;
      }
    }

    const ticketNumber = `WO-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const workOrder: WorkOrderDoc = {
      id: woRef.id,
      propertyId: input.propertyId,
      ticketNumber,
      roomId: input.roomId ?? null,
      roomNumber,
      locationLabel: input.locationLabel,
      title: input.title,
      description: input.description,
      priority: input.priority,
      status: 'open',
      outOfOrderTriggered,
      assignedToName: input.assignedToName ?? null,
      reportedByUid: staff.uid,
      resolvedAt: null,
      createdAt: null,
      updatedAt: null,
    };

    tx.set(woRef, {
      ...workOrder,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'maintenance.work_order_created',
      targetPath: woRef.path,
      metadata: {
        ticketNumber,
        priority: input.priority,
        roomId: input.roomId ?? null,
        outOfOrderTriggered,
      },
    });

    const response: CreateWorkOrderResponse = {
      workOrder: { ...workOrder, createdAt: null, updatedAt: null },
    };
    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'createWorkOrder',
      requestHash,
      result: response,
    });
    return response;
  });
});

export const advanceWorkOrderStatus = onCall(
  async (request): Promise<AdvanceWorkOrderStatusResponse> => {
    const input = parseSchema(AdvanceWorkOrderStatusSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const woRef = propRef.collection('workOrders').doc(input.workOrderId);

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [woRef]);
      const snap = snaps.get(woRef.path)!;
      if (!snap.exists) {
        throw new HttpsError('not-found', `Work order '${input.workOrderId}' not found`);
      }
      const existing = snap.data() as WorkOrderDoc;

      let nextStatus = existing.status;
      if (input.status !== existing.status) {
        try {
          nextStatus = transitionWorkOrder(existing.status, input.status);
        } catch (err) {
          throw new HttpsError(
            'failed-precondition',
            err instanceof Error ? err.message : 'Invalid work order status transition',
          );
        }
      }

      const assignedToName =
        input.assignedToName !== undefined ? input.assignedToName : existing.assignedToName;
      tx.update(woRef, {
        status: nextStatus,
        assignedToName: assignedToName ?? null,
        ...(nextStatus === 'resolved' || nextStatus === 'closed'
          ? { resolvedAt: FieldValue.serverTimestamp() }
          : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'maintenance.work_order_advanced',
        targetPath: woRef.path,
        metadata: {
          ticketNumber: existing.ticketNumber,
          fromStatus: existing.status,
          toStatus: nextStatus,
        },
      });

      return {
        workOrder: {
          ...existing,
          status: nextStatus,
          assignedToName: assignedToName ?? null,
          createdAt: null,
          updatedAt: null,
          resolvedAt: null,
        },
      };
    });
  },
);

export const createLostFoundItem = onCall(
  async (request): Promise<CreateLostFoundItemResponse> => {
    const input = parseSchema(CreateLostFoundItemSchema, request.data);
    const staff = requireStaff(
      request,
      ['housekeeping', 'front_desk', 'admin', 'owner'],
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(input.propertyId);
    const lfRef = propRef.collection('lostFound').doc();
    const roomRef = input.roomId ? propRef.collection('rooms').doc(input.roomId) : null;
    const idemKey = `lf_create_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'createLostFoundItem',
      propertyId: input.propertyId,
      foundLocation: input.foundLocation,
      description: input.description,
    });

    return db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [idemRef, propRef];
      if (roomRef) refs.push(roomRef);
      const snaps = await txGetAllSorted(tx, refs);

      const cached = checkIdempotencySnap<CreateLostFoundItemResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      if (!snaps.get(propRef.path)?.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      let roomNumber: string | null = null;
      if (roomRef) {
        const rSnap = snaps.get(roomRef.path);
        if (rSnap?.exists) {
          roomNumber = (rSnap.data() as RoomDoc).roomNumber;
        }
      }

      const itemNumber = `LF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const item: LostFoundItemDoc = {
        id: lfRef.id,
        propertyId: input.propertyId,
        itemNumber,
        roomId: input.roomId ?? null,
        roomNumber,
        foundLocation: input.foundLocation,
        description: input.description,
        status: 'logged',
        claimedByName: null,
        claimedAt: null,
        loggedByUid: staff.uid,
        createdAt: null,
        updatedAt: null,
      };

      tx.set(lfRef, {
        ...item,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'housekeeping.lost_found_logged',
        targetPath: lfRef.path,
        metadata: {
          itemNumber,
          foundLocation: input.foundLocation,
        },
      });

      const response: CreateLostFoundItemResponse = {
        item: { ...item, createdAt: null, updatedAt: null },
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'createLostFoundItem',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

export const claimLostFoundItem = onCall(async (request): Promise<ClaimLostFoundItemResponse> => {
  const input = parseSchema(ClaimLostFoundItemSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const lfRef = propRef.collection('lostFound').doc(input.itemId);

  return db.runTransaction(async (tx) => {
    const snaps = await txGetAllSorted(tx, [lfRef]);
    const snap = snaps.get(lfRef.path)!;
    if (!snap.exists) {
      throw new HttpsError('not-found', `Lost & found item '${input.itemId}' not found`);
    }
    const existing = snap.data() as LostFoundItemDoc;
    if (existing.status !== 'logged') {
      throw new HttpsError(
        'failed-precondition',
        `Lost & found item is already '${existing.status}'`,
      );
    }

    const nextStatus = input.status ?? 'claimed';
    tx.update(lfRef, {
      status: nextStatus,
      claimedByName: input.claimedByName,
      claimedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'housekeeping.lost_found_resolved',
      targetPath: lfRef.path,
      metadata: {
        itemNumber: existing.itemNumber,
        status: nextStatus,
      },
    });

    return {
      item: {
        ...existing,
        status: nextStatus,
        claimedByName: input.claimedByName,
        claimedAt: null,
        createdAt: null,
        updatedAt: null,
      },
    };
  });
});
