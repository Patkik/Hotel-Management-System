import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AssignHousekeeperRoomsRequest,
  AssignHousekeeperRoomsResponse,
  ClearRoomMaintenanceBlockRequest,
  ClearRoomMaintenanceBlockResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  SetRoomMaintenanceBlockRequest,
  SetRoomMaintenanceBlockResponse,
} from '@hms/domain';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_hk';
const BUSINESS_DATE = '2026-12-08';

describe('Housekeeping assignment & maintenance block operations', () => {
  let frontDeskToken: string;
  let housekeepingToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_hk_1', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    housekeepingToken = await getEmulatorIdToken('staff_hk_1', {
      role: 'housekeeping',
      propertyId: PROP_ID,
    });
  });

  it('assigns rooms to a housekeeper atomically, replays idempotently, and blocks housekeeping role', { timeout: 60_000 }, async () => {
    const req: AssignHousekeeperRoomsRequest = {
      propertyId: PROP_ID,
      roomIds: ['room_101', 'room_102'],
      housekeeperUid: 'staff_hk_1',
      idempotencyKey: 'hk-assign-1',
    };

    const res = await invokeCallable<
      AssignHousekeeperRoomsRequest,
      AssignHousekeeperRoomsResponse
    >('assignHousekeeperRooms', req, frontDeskToken);

    expect(res.updatedRoomIds).toEqual(['room_101', 'room_102']);
    expect(res.housekeeperUid).toBe('staff_hk_1');

    const replay = await invokeCallable<
      AssignHousekeeperRoomsRequest,
      AssignHousekeeperRoomsResponse
    >('assignHousekeeperRooms', req, frontDeskToken);
    expect(replay).toEqual(res);

    const { db } = ensureAdminApp();
    const room101 = await db.doc(`properties/${PROP_ID}/rooms/room_101`).get();
    const room102 = await db.doc(`properties/${PROP_ID}/rooms/room_102`).get();
    expect(room101.data()?.assignedHousekeeperUid).toBe('staff_hk_1');
    expect(room102.data()?.assignedHousekeeperUid).toBe('staff_hk_1');

    const audits = await db
      .collection(`properties/${PROP_ID}/auditLogs`)
      .where('action', '==', 'housekeeping.rooms_assigned')
      .get();
    expect(audits.size).toBe(1);

    await expect(
      invokeCallable<AssignHousekeeperRoomsRequest, AssignHousekeeperRoomsResponse>(
        'assignHousekeeperRooms',
        {
          propertyId: PROP_ID,
          roomIds: ['room_101'],
          housekeeperUid: 'staff_hk_1',
        },
        housekeepingToken,
      ),
    ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });
  });

  it('sets and clears room maintenance blocks atomically while rejecting overlaps and housekeeping callers', { timeout: 60_000 }, async () => {
    const { db } = ensureAdminApp();
    const beforeAvail = await db
      .doc(`properties/${PROP_ID}/availability/cat_std_2026-12-08`)
      .get();
    const initialPhysicalRooms = beforeAvail.data()?.physicalRooms as number;

    const setRes = await invokeCallable<
      SetRoomMaintenanceBlockRequest,
      SetRoomMaintenanceBlockResponse
    >(
      'setRoomMaintenanceBlock',
      {
        propertyId: PROP_ID,
        roomId: 'room_102',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        notes: 'AC compressor replacement',
        idempotencyKey: 'ooo-set-1',
      },
      frontDeskToken,
    );
    expect(setRes).toEqual({ roomId: 'room_102', nightsBlocked: 2 });

    const room102 = await db.doc(`properties/${PROP_ID}/rooms/room_102`).get();
    expect(room102.data()?.housekeepingStatus).toBe('out_of_order');
    expect(room102.data()?.notes).toBe('AC compressor replacement');

    const schedDay1 = await db
      .doc(`properties/${PROP_ID}/roomSchedules/room_102_2026-12-08`)
      .get();
    const schedDay2 = await db
      .doc(`properties/${PROP_ID}/roomSchedules/room_102_2026-12-09`)
      .get();
    expect(schedDay1.data()).toMatchObject({
      lockType: 'out_of_order',
      status: 'blocked',
    });
    expect(schedDay2.data()).toMatchObject({
      lockType: 'out_of_order',
      status: 'blocked',
    });

    const blockedAvail = await db
      .doc(`properties/${PROP_ID}/availability/cat_std_2026-12-08`)
      .get();
    expect(blockedAvail.data()?.physicalRooms).toBe(initialPhysicalRooms - 1);

    // Rejects housekeeping caller
    await expect(
      invokeCallable(
        'clearRoomMaintenanceBlock',
        { propertyId: PROP_ID, roomId: 'room_102', targetStatus: 'dirty' },
        housekeepingToken,
      ),
    ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });

    // Clears OOO back to dirty and restores physicalRooms
    const clearRes = await invokeCallable<
      ClearRoomMaintenanceBlockRequest,
      ClearRoomMaintenanceBlockResponse
    >(
      'clearRoomMaintenanceBlock',
      {
        propertyId: PROP_ID,
        roomId: 'room_102',
        targetStatus: 'dirty',
        idempotencyKey: 'ooo-clear-1',
      },
      frontDeskToken,
    );
    expect(clearRes).toEqual({ roomId: 'room_102', housekeepingStatus: 'dirty' });

    const clearedRoom = await db.doc(`properties/${PROP_ID}/rooms/room_102`).get();
    expect(clearedRoom.data()?.housekeepingStatus).toBe('dirty');

    const clearedSched = await db
      .doc(`properties/${PROP_ID}/roomSchedules/room_102_2026-12-08`)
      .get();
    expect(clearedSched.exists).toBe(false);

    const restoredAvail = await db
      .doc(`properties/${PROP_ID}/availability/cat_std_2026-12-08`)
      .get();
    expect(restoredAvail.data()?.physicalRooms).toBe(initialPhysicalRooms);

    // Clearing a non-OOO room fails
    await expect(
      invokeCallable(
        'clearRoomMaintenanceBlock',
        { propertyId: PROP_ID, roomId: 'room_102' },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // Book room_101, then verify setRoomMaintenanceBlock rejects overlap
    await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Emilio Jacinto',
          email: 'emilio@example.ph',
          phone: '+639175551234',
        },
        source: 'front_desk',
        idempotencyKey: 'hk-overlap-booking-1',
      },
      frontDeskToken,
    );

    await expect(
      invokeCallable(
        'setRoomMaintenanceBlock',
        {
          propertyId: PROP_ID,
          roomId: 'room_101',
          checkIn: '2026-12-08',
          checkOut: '2026-12-10',
          notes: 'Should fail on active booking',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });
  });
});
