import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PROPERTY_ID,
  type CreateBookingRequest,
  type CreateBookingResponse,
  type DevSetEmulatorRoleRequest,
  type DevSetEmulatorRoleResponse,
  type SaveFloorPlanRequest,
  type SaveFloorPlanResponse,
  type SeedDemoPropertyRequest,
  type SeedDemoPropertyResponse,
  type SetStaffRoleRequest,
  type SetStaffRoleResponse,
} from '@hms/domain';
import {
  CallableInvokeError,
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_rbac';
const BUSINESS_DATE = '2026-12-08';

describe('RBAC enforcement, floor-plan sync, and demo property seeder', () => {
  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
  });

  it('rejects unauthenticated callers and restricts wildcard propertyId strictly to owner | admin', async () => {
    await expect(
      invokeCallable<SeedDemoPropertyRequest, SeedDemoPropertyResponse>(
        'createBooking',
        {} as unknown as SeedDemoPropertyRequest,
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);

    const hkToken = await getEmulatorIdToken('hk_user_1', {
      role: 'housekeeping',
      propertyId: PROP_ID,
    });

    await expect(
      invokeCallable<SaveFloorPlanRequest, SaveFloorPlanResponse>(
        'saveFloorPlan',
        {
          propertyId: PROP_ID,
          floorId: 'floor_1',
          floorNumber: 1,
          name: 'Ground Floor',
          gridWidth: 800,
          gridHeight: 400,
          gridSize: 20,
          rooms: [],
          elements: [],
        },
        hkToken,
      ),
    ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });

    // front_desk with wildcard propertyId '*' MUST be denied
    const badWildcardFd = await getEmulatorIdToken('fd_wildcard', {
      role: 'front_desk',
      propertyId: '*',
    });

    await expect(
      invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_101',
          checkIn: '2026-12-08',
          checkOut: '2026-12-09',
          adults: 1,
          children: 0,
          guest: {
            fullName: 'Bad Wildcard',
            email: 'bad@example.ph',
            phone: '+639170000000',
          },
          source: 'front_desk',
          idempotencyKey: 'idem-wild-1',
        },
        badWildcardFd,
      ),
    ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });
  });

  it('supports setStaffRole and devSetEmulatorRole in emulator mode', async () => {
    const ownerToken = await getEmulatorIdToken('owner_1', {
      role: 'owner',
      propertyId: '*',
    });
    await getEmulatorIdToken('target_staff_1', { role: 'guest' });

    const setRes = await invokeCallable<SetStaffRoleRequest, SetStaffRoleResponse>(
      'setStaffRole',
      {
        targetUid: 'target_staff_1',
        role: 'front_desk',
        propertyId: PROP_ID,
      },
      ownerToken,
    );
    expect(setRes.role).toBe('front_desk');

    // Wildcard rejected for front_desk in setStaffRole
    await expect(
      invokeCallable<SetStaffRoleRequest, SetStaffRoleResponse>(
        'setStaffRole',
        {
          targetUid: 'target_staff_1',
          role: 'front_desk',
          propertyId: '*',
        },
        ownerToken,
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);

    const targetToken = await getEmulatorIdToken('target_staff_1');
    const devRes = await invokeCallable<DevSetEmulatorRoleRequest, DevSetEmulatorRoleResponse>(
      'devSetEmulatorRole',
      {
        role: 'admin',
        propertyId: DEFAULT_PROPERTY_ID,
      },
      targetToken,
    );
    expect(devRes.role).toBe('admin');
    expect(devRes.propertyId).toBe(DEFAULT_PROPERTY_ID);
  });

  it('atomically syncs floor plan rooms and rejects removing a room with active future roomSchedules', async () => {
    const adminToken = await getEmulatorIdToken('admin_fp', {
      role: 'admin',
      propertyId: PROP_ID,
    });
    const fdToken = await getEmulatorIdToken('fd_fp', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });

    // Book room_101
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
          fullName: 'Stay Guest',
          email: 'stay@example.ph',
          phone: '+639171234567',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-fp-lock',
      },
      fdToken,
    );

    // Attempt to remove room_101 via saveFloorPlan -> must reject failed-precondition
    await expect(
      invokeCallable<SaveFloorPlanRequest, SaveFloorPlanResponse>(
        'saveFloorPlan',
        {
          propertyId: PROP_ID,
          floorId: 'floor_1',
          floorNumber: 1,
          name: 'Ground Floor',
          gridWidth: 800,
          gridHeight: 400,
          gridSize: 20,
          rooms: [
            {
              roomId: 'room_102',
              roomNumber: '102',
              categoryId: 'cat_std',
              x: 180,
              y: 40,
              width: 120,
              height: 80,
              placementTags: ['quiet'],
            },
          ],
          elements: [],
        },
        adminToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // Adding a new room_103 while preserving room_101 succeeds
    const saved = await invokeCallable<SaveFloorPlanRequest, SaveFloorPlanResponse>(
      'saveFloorPlan',
      {
        propertyId: PROP_ID,
        floorId: 'floor_1',
        floorNumber: 1,
        name: 'Ground Floor Updated',
        gridWidth: 900,
        gridHeight: 420,
        gridSize: 20,
        rooms: [
          {
            roomId: 'room_101',
            roomNumber: '101',
            categoryId: 'cat_std',
            x: 40,
            y: 40,
            width: 120,
            height: 80,
            placementTags: ['quiet'],
          },
          {
            roomId: 'room_102',
            roomNumber: '102',
            categoryId: 'cat_std',
            x: 180,
            y: 40,
            width: 120,
            height: 80,
            placementTags: ['street_side'],
          },
          {
            roomId: 'room_103',
            roomNumber: '103',
            categoryId: 'cat_std',
            x: 320,
            y: 40,
            width: 120,
            height: 80,
            placementTags: ['ground_floor'],
          },
        ],
        elements: [
          {
            id: 'el_stairs_1',
            kind: 'stairs',
            label: 'Main Stairs',
            x: 20,
            y: 200,
            width: 80,
            height: 60,
          },
        ],
      },
      adminToken,
    );
    expect(saved.roomCount).toBe(3);

    const { db } = ensureAdminApp();
    const room103 = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('rooms')
      .doc('room_103')
      .get();
    expect(room103.exists).toBe(true);
    expect(room103.data()?.roomNumber).toBe('103');
  });

  it('seeds Casa Mabini Boutique Hotel idempotently with 3 floors and 14 rooms', async () => {
    const ownerToken = await getEmulatorIdToken('owner_seed', {
      role: 'owner',
      propertyId: '*',
    });

    const first = await invokeCallable<SeedDemoPropertyRequest, SeedDemoPropertyResponse>(
      'seedDemoProperty',
      {},
      ownerToken,
    );
    expect(first.propertyId).toBe(DEFAULT_PROPERTY_ID);
    expect(first.floorCount).toBe(3);
    expect(first.roomCount).toBe(14);
    expect(first.categoryCount).toBe(3);

    // Idempotent second run
    const second = await invokeCallable<SeedDemoPropertyRequest, SeedDemoPropertyResponse>(
      'seedDemoProperty',
      { propertyId: DEFAULT_PROPERTY_ID },
      ownerToken,
    );
    expect(second.roomCount).toBe(14);

    const { db } = ensureAdminApp();
    const roomsSnap = await db
      .collection('properties')
      .doc(DEFAULT_PROPERTY_ID)
      .collection('rooms')
      .get();
    expect(roomsSnap.size).toBe(14);
  });
});
