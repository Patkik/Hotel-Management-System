import {
  ListStaffDirectorySchema,
  STAFF_ROLES,
  UpdatePropertySettingsSchema,
  type ListStaffDirectoryResponse,
  type StaffDirectoryEntry,
  type StaffRole,
  type UpdatePropertySettingsResponse,
} from '@hms/domain';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, auth, db } from '../firebase';
import { parseSchema, txGetAllSorted, writeAuditLog } from '../transactions/slotLock';

export const updatePropertySettings = onCall(
  async (request): Promise<UpdatePropertySettingsResponse> => {
    const input = parseSchema(UpdatePropertySettingsSchema, request.data);
    const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const updatedAtIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [propRef]);
      const propSnap = snaps.get(propRef.path)!;
      if (!propSnap.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      const patch: Record<string, unknown> = {
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (input.name !== undefined) patch.name = input.name;
      if (input.tin !== undefined) patch.tin = input.tin;
      if (input.address !== undefined) patch.address = input.address;
      if (input.phone !== undefined) patch.phone = input.phone;
      if (input.email !== undefined) patch.email = input.email;
      if (input.checkInTime !== undefined) patch.checkInTime = input.checkInTime;
      if (input.checkOutTime !== undefined) patch.checkOutTime = input.checkOutTime;
      if (input.nightAuditCutoffTime !== undefined) {
        patch.nightAuditCutoffTime = input.nightAuditCutoffTime;
      }
      if (input.cancellationPolicy !== undefined) {
        patch.cancellationPolicy = input.cancellationPolicy;
      }

      tx.update(propRef, patch);
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'property.settings_updated',
        targetPath: propRef.path,
        metadata: {
          updatedFields: Object.keys(patch)
            .filter((k) => k !== 'updatedAt')
            .join(','),
        },
      });
    });

    return {
      propertyId: input.propertyId,
      updatedAtIso,
    };
  },
);

export const listStaffDirectory = onCall(
  async (request): Promise<ListStaffDirectoryResponse> => {
    const input = parseSchema(ListStaffDirectorySchema, request.data);
    requireStaff(request, ['admin', 'owner'], input.propertyId);

    const result = await auth.listUsers(200);
    const staff: StaffDirectoryEntry[] = [];

    for (const user of result.users) {
      const claims = (user.customClaims ?? {}) as { role?: unknown; propertyId?: unknown };
      if (
        typeof claims.role === 'string' &&
        (STAFF_ROLES as readonly string[]).includes(claims.role) &&
        typeof claims.propertyId === 'string' &&
        (claims.propertyId === input.propertyId || claims.propertyId === '*')
      ) {
        staff.push({
          uid: user.uid,
          email: user.email ?? '',
          displayName: user.displayName ?? user.email ?? user.uid,
          role: claims.role as StaffRole,
          propertyId: claims.propertyId,
          disabled: user.disabled,
        });
      }
    }

    staff.sort((a, b) => a.role.localeCompare(b.role) || a.displayName.localeCompare(b.displayName));
    return { staff };
  },
);
