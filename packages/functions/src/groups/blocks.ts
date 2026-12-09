import crypto from 'node:crypto';
import {
  assertCentavos,
  CreateGroupBlockSchema,
  CURRENCY,
  generateConfirmationCode,
  normalizeGuestEmailId,
  PickUpGroupRoomSchema,
  ReleaseGroupBlockSchema,
  type AvailabilityDoc,
  type BookingDoc,
  type CreateGroupBlockResponse,
  type GroupBlockDoc,
  type GuestProfileDoc,
  type PickUpGroupRoomResponse,
  type PropertyDoc,
  type ReleaseGroupBlockResponse,
  type RoomCategoryDoc,
  type RoomDoc,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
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
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

function extractSurnameLower(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return (parts[parts.length - 1] ?? fullName).toLowerCase();
}

export const createGroupBlock = onCall(async (request): Promise<CreateGroupBlockResponse> => {
  const input = parseSchema(CreateGroupBlockSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
  const nights = computeNightsOrThrow(input.checkIn, input.checkOut);

  const propRef = db.collection('properties').doc(input.propertyId);
  const catRef = propRef.collection('roomCategories').doc(input.categoryId);
  const blockRef = propRef.collection('groupBlocks').doc();
  const idemKey = `grp_create_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);
  const requestHash = computeRequestHash({
    operation: 'createGroupBlock',
    propertyId: input.propertyId,
    groupName: input.groupName,
    categoryId: input.categoryId,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    allottedRooms: input.allottedRooms,
    negotiatedRateCentavos: input.negotiatedRateCentavos,
  });

  const prePropSnap = await propRef.get();
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

  return db.runTransaction(async (tx) => {
    const availRefs = nights.map((dateKey) =>
      propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`),
    );
    const snaps = await txGetAllSorted(tx, [
      idemRef,
      propRef,
      catRef,
      auditDayRef(propRef, preBusinessDate),
      ...availRefs,
    ]);

    const cached = checkIdempotencySnap<CreateGroupBlockResponse>(
      snaps.get(idemRef.path)!,
      requestHash,
    );
    if (cached) return cached;

    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const property = propSnap.data() as PropertyDoc;
    await assertBusinessDayNotLocked(tx, propRef, property.businessDate, snaps);

    const catSnap = snaps.get(catRef.path)!;
    if (!catSnap.exists) {
      throw new HttpsError('not-found', `Category '${input.categoryId}' not found`);
    }
    const category = catSnap.data() as RoomCategoryDoc;

    // Validate sell capacity across every stay night before incrementing activeHolds
    for (const [idx, dateKey] of nights.entries()) {
      const availRef = availRefs[idx]!;
      const availSnap = snaps.get(availRef.path)!;
      const avail: AvailabilityDoc = availSnap.exists
        ? (availSnap.data() as AvailabilityDoc)
        : {
            categoryId: input.categoryId,
            dateKey,
            physicalRooms: category.physicalRoomCount,
            overbookingBuffer: property.overbookingBuffer ?? 0,
            sold: 0,
            activeHolds: 0,
            rateCentavos: category.baseRateCentavos,
          };
      const sellable = avail.physicalRooms + avail.overbookingBuffer - avail.sold - avail.activeHolds;
      if (sellable < input.allottedRooms) {
        throw new HttpsError(
          'failed-precondition',
          `Insufficient sellable inventory on ${dateKey}: need ${input.allottedRooms}, available ${Math.max(0, sellable)}`,
        );
      }
    }

    for (const [idx, dateKey] of nights.entries()) {
      const availRef = availRefs[idx]!;
      const availSnap = snaps.get(availRef.path)!;
      if (availSnap.exists) {
        tx.update(availRef, {
          activeHolds: FieldValue.increment(input.allottedRooms),
        });
      } else {
        tx.set(availRef, {
          categoryId: input.categoryId,
          dateKey,
          physicalRooms: category.physicalRoomCount,
          overbookingBuffer: property.overbookingBuffer ?? 0,
          sold: 0,
          activeHolds: input.allottedRooms,
          rateCentavos: category.baseRateCentavos,
        });
      }
    }

    const block: GroupBlockDoc = {
      id: blockRef.id,
      propertyId: input.propertyId,
      groupName: input.groupName,
      companyName: input.companyName ?? null,
      contactName: input.contactName,
      contactEmail: input.contactEmail.toLowerCase(),
      contactPhone: input.contactPhone ?? null,
      categoryId: input.categoryId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      nights: nights.length,
      cutoffDate: input.cutoffDate,
      allottedRooms: input.allottedRooms,
      pickedUpRooms: 0,
      negotiatedRateCentavos: assertCentavos(input.negotiatedRateCentavos),
      folioRouting: input.folioRouting,
      status: 'active',
      masterFolioTotalCentavos: 0,
      notes: input.notes ?? '',
      createdByUid: staff.uid,
      createdAt: null,
      updatedAt: null,
    };

    tx.set(blockRef, {
      ...block,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'group_block.created',
      targetPath: blockRef.path,
      metadata: {
        groupName: input.groupName,
        categoryId: input.categoryId,
        allottedRooms: input.allottedRooms,
        nights: nights.length,
      },
    });

    const response: CreateGroupBlockResponse = {
      block: { ...block, createdAt: null, updatedAt: null },
    };
    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'createGroupBlock',
      requestHash,
      result: response,
    });

    return response;
  });
});

export const pickUpGroupRoom = onCall(async (request): Promise<PickUpGroupRoomResponse> => {
  const input = parseSchema(PickUpGroupRoomSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const blockRef = propRef.collection('groupBlocks').doc(input.groupBlockId);
  const bookingRef = propRef.collection('bookings').doc();
  const roomRef = input.roomId ? propRef.collection('rooms').doc(input.roomId) : null;
  const guestId = normalizeGuestEmailId(input.guest.email);
  const guestRef = propRef.collection('guests').doc(guestId);
  const idemKey = `grp_pickup_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);
  const requestHash = computeRequestHash({
    operation: 'pickUpGroupRoom',
    propertyId: input.propertyId,
    groupBlockId: input.groupBlockId,
    roomId: input.roomId ?? null,
    guestEmail: input.guest.email.toLowerCase(),
  });

  const [prePropSnap, preBlockSnap] = await Promise.all([propRef.get(), blockRef.get()]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  if (!preBlockSnap.exists) {
    throw new HttpsError('not-found', `Group block '${input.groupBlockId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preBlock = preBlockSnap.data() as GroupBlockDoc;
  const nights = computeNightsOrThrow(preBlock.checkIn, preBlock.checkOut);

  return db.runTransaction(async (tx) => {
    const availRefs = nights.map((d) =>
      propRef.collection('availability').doc(`${preBlock.categoryId}_${d}`),
    );
    const schedRefs = input.roomId
      ? nights.map((d) => propRef.collection('roomSchedules').doc(`${input.roomId}_${d}`))
      : [];

    const refsToRead: DocumentReference[] = [
      idemRef,
      propRef,
      blockRef,
      guestRef,
      auditDayRef(propRef, preBusinessDate),
      ...availRefs,
      ...schedRefs,
    ];
    if (roomRef) refsToRead.push(roomRef);

    const snaps = await txGetAllSorted(tx, refsToRead);
    const cached = checkIdempotencySnap<PickUpGroupRoomResponse>(
      snaps.get(idemRef.path)!,
      requestHash,
    );
    if (cached) return cached;

    const property = snaps.get(propRef.path)!.data() as PropertyDoc;
    await assertBusinessDayNotLocked(tx, propRef, property.businessDate, snaps);

    const blockSnap = snaps.get(blockRef.path)!;
    if (!blockSnap.exists) {
      throw new HttpsError('not-found', `Group block '${input.groupBlockId}' not found`);
    }
    const block = blockSnap.data() as GroupBlockDoc;
    if (block.status !== 'active') {
      throw new HttpsError(
        'failed-precondition',
        `Cannot pick up room from group block in status '${block.status}'`,
      );
    }
    if (block.pickedUpRooms >= block.allottedRooms) {
      throw new HttpsError('failed-precondition', 'All allotted rooms in this group block are already picked up');
    }

    if (roomRef) {
      const roomSnap = snaps.get(roomRef.path)!;
      if (!roomSnap.exists) {
        throw new HttpsError('not-found', `Room '${input.roomId}' not found`);
      }
      const room = roomSnap.data() as RoomDoc;
      if (room.categoryId !== block.categoryId) {
        throw new HttpsError(
          'failed-precondition',
          `Room ${room.roomNumber} does not belong to block category '${block.categoryId}'`,
        );
      }
      if (room.housekeepingStatus === 'out_of_order') {
        throw new HttpsError('failed-precondition', `Room ${room.roomNumber} is out_of_order`);
      }
      for (const sRef of schedRefs) {
        if (snaps.get(sRef.path)?.exists) {
          throw new HttpsError('failed-precondition', `Room ${room.roomNumber} is already locked on selected dates`);
        }
      }
    }

    // Move 1 unit from activeHolds -> sold across every stay night
    for (const availRef of availRefs) {
      const aSnap = snaps.get(availRef.path)!;
      if (!aSnap.exists) {
        throw new HttpsError('failed-precondition', 'Availability record missing for group block night');
      }
      const avail = aSnap.data() as AvailabilityDoc;
      tx.update(availRef, {
        activeHolds: Math.max(0, avail.activeHolds - 1),
        sold: avail.sold + 1,
      });
    }

    if (input.roomId) {
      for (const [idx, dateKey] of nights.entries()) {
        const sRef = schedRefs[idx]!;
        tx.set(sRef, {
          roomId: input.roomId,
          dateKey,
          categoryId: block.categoryId,
          lockType: 'booking',
          bookingId: bookingRef.id,
          holdId: null,
          status: 'confirmed',
        });
      }
    }

    const totalCentavos = assertCentavos(block.negotiatedRateCentavos * block.nights);
    const stayToken = generateStayToken();
    const confirmationCode = generateConfirmationCode(crypto.randomBytes(6));
    const routedToMaster = block.folioRouting !== 'guest_all';

    const booking: BookingDoc = {
      id: bookingRef.id,
      confirmationCode,
      propertyId: input.propertyId,
      categoryId: block.categoryId,
      roomId: input.roomId ?? null,
      checkIn: block.checkIn,
      checkOut: block.checkOut,
      nights: block.nights,
      adults: input.adults,
      children: input.children,
      guest: {
        fullName: input.guest.fullName,
        surnameLower: extractSurnameLower(input.guest.fullName),
        email: input.guest.email.toLowerCase(),
        phone: input.guest.phone,
      },
      status: 'confirmed',
      paymentStatus: 'unpaid',
      totalCentavos,
      paidCentavos: 0,
      balanceCentavos: totalCentavos,
      currency: CURRENCY,
      source: 'group_block',
      stayTokenHash: hashStayToken(stayToken),
      guestProfileId: guestId,
      groupBlockId: block.id,
      folioRouting: block.folioRouting,
      createdByUid: staff.uid,
      createdAt: null,
      updatedAt: null,
    };
    tx.set(bookingRef, {
      ...booking,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const nextPickedUp = block.pickedUpRooms + 1;
    const nextStatus = nextPickedUp >= block.allottedRooms ? 'picked_up' : 'active';
    tx.update(blockRef, {
      pickedUpRooms: nextPickedUp,
      status: nextStatus,
      masterFolioTotalCentavos: routedToMaster
        ? assertCentavos(block.masterFolioTotalCentavos + totalCentavos)
        : block.masterFolioTotalCentavos,
      updatedAt: FieldValue.serverTimestamp(),
    });

    const existingGuestSnap = snaps.get(guestRef.path)!;
    const existingGuest = existingGuestSnap.exists
      ? (existingGuestSnap.data() as GuestProfileDoc)
      : null;
    tx.set(
      guestRef,
      {
        id: guestId,
        propertyId: input.propertyId,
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
        lastStayDate: block.checkIn,
        createdAt: existingGuest?.createdAt ?? FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    writeTransactionEntry(tx, input.propertyId, {
      bookingId: bookingRef.id,
      paymentSessionId: null,
      type: routedToMaster ? 'group_master_transfer' : 'stay_charge',
      direction: 'debit',
      amountCentavos: totalCentavos,
      providerRef: block.id,
      reason: `Group block ${block.groupName} room pick-up (${block.folioRouting})`,
      actorUid: staff.uid,
      businessDate: property.businessDate,
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'group_block.room_picked_up',
      targetPath: blockRef.path,
      metadata: {
        groupBlockId: block.id,
        bookingId: bookingRef.id,
        confirmationCode,
        pickedUpRooms: nextPickedUp,
      },
    });

    const response: PickUpGroupRoomResponse = {
      bookingId: bookingRef.id,
      confirmationCode,
      groupBlockId: block.id,
      pickedUpRooms: nextPickedUp,
      remainingRooms: block.allottedRooms - nextPickedUp,
      stayToken,
    };
    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'pickUpGroupRoom',
      requestHash,
      result: response,
    });
    return response;
  });
});

export const releaseGroupBlock = onCall(async (request): Promise<ReleaseGroupBlockResponse> => {
  const input = parseSchema(ReleaseGroupBlockSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const blockRef = propRef.collection('groupBlocks').doc(input.groupBlockId);
  const idemKey = input.idempotencyKey ? `grp_rel_${input.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'releaseGroupBlock',
    propertyId: input.propertyId,
    groupBlockId: input.groupBlockId,
  });

  const preBlockSnap = await blockRef.get();
  if (!preBlockSnap.exists) {
    throw new HttpsError('not-found', `Group block '${input.groupBlockId}' not found`);
  }
  const preBlock = preBlockSnap.data() as GroupBlockDoc;
  const nights = computeNightsOrThrow(preBlock.checkIn, preBlock.checkOut);

  return db.runTransaction(async (tx) => {
    const availRefs = nights.map((d) =>
      propRef.collection('availability').doc(`${preBlock.categoryId}_${d}`),
    );
    const refs: DocumentReference[] = [blockRef, ...availRefs];
    if (idemRef) refs.push(idemRef);

    const snaps = await txGetAllSorted(tx, refs);
    if (idemRef) {
      const cached = checkIdempotencySnap<ReleaseGroupBlockResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }

    const blockSnap = snaps.get(blockRef.path)!;
    if (!blockSnap.exists) {
      throw new HttpsError('not-found', `Group block '${input.groupBlockId}' not found`);
    }
    const block = blockSnap.data() as GroupBlockDoc;
    if (block.status !== 'active') {
      throw new HttpsError(
        'failed-precondition',
        `Group block is already in status '${block.status}'`,
      );
    }

    const remainingRooms = Math.max(0, block.allottedRooms - block.pickedUpRooms);
    if (remainingRooms > 0) {
      for (const aRef of availRefs) {
        const aSnap = snaps.get(aRef.path);
        if (aSnap?.exists) {
          const avail = aSnap.data() as AvailabilityDoc;
          tx.update(aRef, {
            activeHolds: Math.max(0, avail.activeHolds - remainingRooms),
          });
        }
      }
    }

    tx.update(blockRef, {
      status: 'released',
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'group_block.released',
      targetPath: blockRef.path,
      metadata: {
        groupBlockId: block.id,
        releasedRooms: remainingRooms,
        reason: input.reason ?? 'cutoff_release',
      },
    });

    const response: ReleaseGroupBlockResponse = {
      groupBlockId: block.id,
      releasedRooms: remainingRooms,
      status: 'released',
    };
    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'releaseGroupBlock',
        requestHash,
        result: response,
      });
    }
    return response;
  });
});
