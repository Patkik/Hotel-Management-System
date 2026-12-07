import { STAFF_ROLES, type StaffRole } from '@hms/domain';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';

export interface StaffContext {
  uid: string;
  role: StaffRole;
  propertyId: string;
}

function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === 'string' && (STAFF_ROLES as readonly string[]).includes(value);
}

export function isEmulatorOnly(): boolean {
  return (
    process.env.FUNCTIONS_EMULATOR === 'true' ||
    Boolean(process.env.FIRESTORE_EMULATOR_HOST)
  );
}

export function isDevSimulatorAllowed(): boolean {
  return (
    !process.env.PAYMONGO_SECRET_KEY &&
    (isEmulatorOnly() || process.env.HMS_ALLOW_DEV_SIMULATOR === 'true')
  );
}

/**
 * Derives actor identity and RBAC role strictly from verified Firebase Auth claims.
 * Wildcard propertyId ('*') is permitted ONLY for 'owner' and 'admin'.
 */
export function requireStaff(
  request: CallableRequest<unknown>,
  allowedRoles: readonly StaffRole[],
  targetPropertyId: string,
): StaffContext {
  const uid = request.auth?.uid;
  const token = request.auth?.token as Record<string, unknown> | undefined;

  if (!uid || !token) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }

  const role = token.role;
  const claimPropertyId = token.propertyId;

  if (!isStaffRole(role)) {
    throw new HttpsError('permission-denied', 'Staff role claim is required');
  }

  if (!allowedRoles.includes(role)) {
    throw new HttpsError(
      'permission-denied',
      `Role '${role}' is not authorized for this operation`,
    );
  }

  if (typeof claimPropertyId !== 'string' || claimPropertyId.length === 0) {
    throw new HttpsError('permission-denied', 'Property claim is missing');
  }

  if (claimPropertyId === '*') {
    if (role !== 'owner' && role !== 'admin') {
      throw new HttpsError(
        'permission-denied',
        'Wildcard property access is restricted to owner and admin roles',
      );
    }
    return { uid, role, propertyId: claimPropertyId };
  }

  if (claimPropertyId !== targetPropertyId) {
    throw new HttpsError(
      'permission-denied',
      'Staff member is not authorized for this property',
    );
  }

  return { uid, role, propertyId: claimPropertyId };
}
