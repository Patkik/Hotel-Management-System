import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PROPERTY_ID,
  type CreateBookingRequest,
  type CreateBookingResponse,
  type DeleteRoomCategoryRequest,
  type DeleteRoomCategoryResponse,
  type DevSetEmulatorRoleRequest,
  type DevSetEmulatorRoleResponse,
  type SaveFloorPlanRequest,
  type SaveFloorPlanResponse,
  type SeedDemoPropertyRequest,
  type SeedDemoPropertyResponse,
  type SetStaffRoleRequest,
  type SetStaffRoleResponse,
  type UpsertRoomCategoryRequest,
  type UpsertRoomCategoryResponse,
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
    await getEmulatorIdToken('target_staff_1', { role: 'guest' }, { forceRefresh: true });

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

    const targetToken = await getEmulatorIdToken('target_staff_1', undefined, { forceRefresh: true });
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

  it('returns UNAUTHENTICATED (not INTERNAL) from devSetEmulatorRole when token UID no longer exists in Auth Emulator', async () => {
    const staleUid = 'deleted_emulator_uid_1';
    const staleToken = await getEmulatorIdToken(
      staleUid,
      { role: 'owner', propertyId: DEFAULT_PROPERTY_ID },
      { forceRefresh: true },
    );
    // Warm the token once while the user exists (simulating an already-verified emulator JWT),
    // then delete the user from Auth Emulator (simulating an emulator restart) before re-invoking.
    const initialRes = await invokeCallable<
      DevSetEmulatorRoleRequest,
      DevSetEmulatorRoleResponse
    >(
      'devSetEmulatorRole',
      {
        role: 'owner',
        propertyId: DEFAULT_PROPERTY_ID,
      },
      staleToken,
    );
    expect(initialRes.uid).toBe(staleUid);

    await ensureAdminApp().auth.deleteUser(staleUid);

    await expect(
      invokeCallable<DevSetEmulatorRoleRequest, DevSetEmulatorRoleResponse>(
        'devSetEmulatorRole',
        {
          role: 'admin',
          propertyId: DEFAULT_PROPERTY_ID,
        },
        staleToken,
      ),
    ).rejects.toMatchObject({ status: 'UNAUTHENTICATED' });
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

  it(
    'restricts custom room category creation, editing, and deletion strictly to owner and admin with floor-plan & availability sync',
    { timeout: 60_000 },
    async () => {
      const fdToken = await getEmulatorIdToken('fd_cat_1', {
        role: 'front_desk',
        propertyId: PROP_ID,
      });
      const hkToken = await getEmulatorIdToken('hk_cat_1', {
        role: 'housekeeping',
        propertyId: PROP_ID,
      });
      const adminToken = await getEmulatorIdToken('admin_cat_1', {
        role: 'admin',
        propertyId: PROP_ID,
      });
      const ownerToken = await getEmulatorIdToken('owner_cat_1', {
        role: 'owner',
        propertyId: '*',
      });

      // Front Desk & Housekeeping must be denied
      for (const token of [fdToken, hkToken]) {
        await expect(
          invokeCallable<UpsertRoomCategoryRequest, UpsertRoomCategoryResponse>(
            'upsertRoomCategory',
            {
              propertyId: PROP_ID,
              name: 'Unauthorized Suite',
              description: 'Should fail RBAC',
              maxGuests: 2,
              baseRateCentavos: 500_000,
              amenities: ['wifi'],
              sortOrder: 3,
              idempotencyKey: 'cat_unauth',
            },
            token,
          ),
        ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });
      }

      // Admin creates Luxury Penthouse
      const created = await invokeCallable<
        UpsertRoomCategoryRequest,
        UpsertRoomCategoryResponse
      >(
        'upsertRoomCategory',
        {
          propertyId: PROP_ID,
          name: 'Luxury Penthouse',
          description: 'Top-floor corner suite with private capiz terrace',
          maxGuests: 4,
          baseRateCentavos: 850_000,
          amenities: ['wifi', 'ac', 'balcony', 'bathtub'],
          sortOrder: 4,
          idempotencyKey: 'cat_create_lux_1',
        },
        adminToken,
      );
      expect(created.created).toBe(true);
      expect(created.category.physicalRoomCount).toBe(0);
      expect(created.materializedAvailabilityDocs).toBe(60);

      // Idempotent replay returns identical result
      const replayed = await invokeCallable<
        UpsertRoomCategoryRequest,
        UpsertRoomCategoryResponse
      >(
        'upsertRoomCategory',
        {
          propertyId: PROP_ID,
          name: 'Luxury Penthouse',
          description: 'Top-floor corner suite with private capiz terrace',
          maxGuests: 4,
          baseRateCentavos: 850_000,
          amenities: ['wifi', 'ac', 'balcony', 'bathtub'],
          sortOrder: 4,
          idempotencyKey: 'cat_create_lux_1',
        },
        adminToken,
      );
      expect(replayed.category.id).toBe(created.category.id);

      const { db } = ensureAdminApp();
      const catId = created.category.id;
      const flexPlan = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('ratePlans')
        .doc(`plan_${catId}_flex`)
        .get();
      expect(flexPlan.exists).toBe(true);
      expect(flexPlan.data()?.active).toBe(true);

      // Owner updates category name & rate, preserving physicalRoomCount
      const updated = await invokeCallable<
        UpsertRoomCategoryRequest,
        UpsertRoomCategoryResponse
      >(
        'upsertRoomCategory',
        {
          propertyId: PROP_ID,
          categoryId: catId,
          name: 'Royal Luxury Suite',
          description: 'Updated description for heritage luxury tier',
          maxGuests: 4,
          baseRateCentavos: 920_000,
          amenities: ['wifi', 'ac', 'bathtub'],
          sortOrder: 4,
          idempotencyKey: 'cat_upd_lux_1',
        },
        ownerToken,
      );
      expect(updated.created).toBe(false);
      expect(updated.category.name).toBe('Royal Luxury Suite');
      expect(updated.category.baseRateCentavos).toBe(920_000);
      expect(updated.category.physicalRoomCount).toBe(0);

      const availSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc(`${catId}_${BUSINESS_DATE}`)
        .get();
      expect(availSnap.data()?.rateCentavos).toBe(920_000);

      // Assign room_103 on Floor 1 to Royal Luxury Suite -> physicalRoomCount becomes 1
      await invokeCallable<SaveFloorPlanRequest, SaveFloorPlanResponse>(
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
              placementTags: ['quiet'],
            },
            {
              roomId: 'room_103',
              roomNumber: '103',
              categoryId: catId,
              x: 320,
              y: 40,
              width: 120,
              height: 80,
              placementTags: ['quiet'],
            },
          ],
          elements: [],
        },
        adminToken,
      );

      // Cannot delete while rooms are assigned
      await expect(
        invokeCallable<DeleteRoomCategoryRequest, DeleteRoomCategoryResponse>(
          'deleteRoomCategory',
          { propertyId: PROP_ID, categoryId: catId, idempotencyKey: 'cat_del_fail' },
          ownerToken,
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      // Unassign room_103 -> physicalRoomCount drops back to 0 -> delete succeeds
      await invokeCallable<SaveFloorPlanRequest, SaveFloorPlanResponse>(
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
              placementTags: ['quiet'],
            },
          ],
          elements: [],
        },
        adminToken,
      );

      const deleted = await invokeCallable<
        DeleteRoomCategoryRequest,
        DeleteRoomCategoryResponse
      >(
        'deleteRoomCategory',
        { propertyId: PROP_ID, categoryId: catId, idempotencyKey: 'cat_del_ok' },
        ownerToken,
      );
      expect(deleted.deleted).toBe(true);
      expect((await db.collection('properties').doc(PROP_ID).collection('roomCategories').doc(catId).get()).exists).toBe(false);
      expect((await db.collection('properties').doc(PROP_ID).collection('ratePlans').doc(`plan_${catId}_flex`).get()).exists).toBe(false);
    },
  );
});
