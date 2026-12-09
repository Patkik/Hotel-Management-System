import {
  DevSetEmulatorRoleSchema,
  SetStaffRoleSchema,
  type DevSetEmulatorRoleResponse,
  type HmsCustomClaims,
  type SetStaffRoleResponse,
} from '@hms/domain';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { isEmulatorOnly, requireStaff } from '../auth/rbac';
import { FieldValue, auth, db } from '../firebase';
import { parseSchema } from '../transactions/slotLock';

export const setStaffRole = onCall(async (request): Promise<SetStaffRoleResponse> => {
  const input = parseSchema(SetStaffRoleSchema, request.data);
  const caller = requireStaff(request, ['admin', 'owner'], input.propertyId);

  if (input.role === 'owner' && caller.role !== 'owner') {
    throw new HttpsError(
      'permission-denied',
      'Only an owner may assign the owner role',
    );
  }

  if (input.propertyId === '*' && input.role !== 'owner' && input.role !== 'admin') {
    throw new HttpsError(
      'permission-denied',
      'Wildcard propertyId (*) is restricted to owner and admin roles',
    );
  }

  const claims: HmsCustomClaims = {
    role: input.role,
    propertyId: input.propertyId,
  };
  await auth.setCustomUserClaims(input.targetUid, claims);

  const auditPropertyId = input.propertyId === '*' ? 'prop_demo_manila' : input.propertyId;
  await db
    .collection('properties')
    .doc(auditPropertyId)
    .collection('auditLogs')
    .add({
      actorUid: caller.uid,
      actorRole: caller.role,
      action: 'staff.role_updated',
      targetPath: `users/${input.targetUid}`,
      metadata: {
        targetUid: input.targetUid,
        role: input.role,
        propertyId: input.propertyId,
      },
      createdAt: FieldValue.serverTimestamp(),
    });

  return {
    targetUid: input.targetUid,
    role: input.role,
    propertyId: input.propertyId,
  };
});

export const devSetEmulatorRole = onCall(
  async (request): Promise<DevSetEmulatorRoleResponse> => {
    if (!isEmulatorOnly()) {
      throw new HttpsError(
        'failed-precondition',
        'devSetEmulatorRole is strictly limited to Firebase Emulator environments',
      );
    }

    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError('unauthenticated', 'Authentication required');
    }

    const input = parseSchema(DevSetEmulatorRoleSchema, request.data);
    if (input.propertyId === '*' && input.role !== 'owner' && input.role !== 'admin') {
      throw new HttpsError(
        'permission-denied',
        'Wildcard propertyId (*) is restricted to owner and admin roles',
      );
    }

    const claims: HmsCustomClaims = {
      role: input.role,
      propertyId: input.propertyId,
    };
    try {
      await auth.setCustomUserClaims(uid, claims);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/user-not-found') {
        throw new HttpsError(
          'unauthenticated',
          'Emulator auth user no longer exists after emulator restart; sign in again.',
        );
      }
      throw err;
    }

    return {
      uid,
      role: input.role,
      propertyId: input.propertyId,
    };
  },
);
