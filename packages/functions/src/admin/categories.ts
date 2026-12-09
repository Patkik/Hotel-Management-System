import {
  assertCentavos,
  DeleteRoomCategorySchema,
  UpsertRoomCategorySchema,
  type AvailabilityDoc,
  type BookingDoc,
  type DeleteRoomCategoryResponse,
  type HoldDoc,
  type PropertyDoc,
  type RatePlanDoc,
  type RoomCategoryDoc,
  type UpsertRoomCategoryResponse,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { logStructured } from '../observability/logger';
import { materializePropertyAvailability } from '../scheduled/rollover';
import {
  checkIdempotencySnap,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
  writeIdempotencyInProgress,
} from '../transactions/slotLock';

const MATERIALIZE_HORIZON_DAYS = 60;
const BATCH_DELETE_LIMIT = 400;

function slugifyCategoryId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return base ? `cat_${base}` : '';
}

function normalizeAmenities(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const cleaned = item.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

/**
 * Owner/Admin-only callable to create or update a RoomCategory (e.g. Standard, Deluxe, Luxury)
 * and materialize 60 days of availability pricing plus a default Flexible rate plan on creation.
 */
export const upsertRoomCategory = onCall(
  async (request): Promise<UpsertRoomCategoryResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(UpsertRoomCategorySchema, request.data);
    const staff = requireStaff(request, ['owner', 'admin'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const categoriesCol = propRef.collection('roomCategories');
    const normalizedAmenities = normalizeAmenities(input.amenities);
    const baseRateCentavos = assertCentavos(input.baseRateCentavos);
    const idemRef = input.idempotencyKey
      ? propRef.collection('idempotency').doc(`cat_upsert_${input.idempotencyKey}`)
      : null;

    const requestHash = computeRequestHash({
      operation: 'upsertRoomCategory',
      propertyId: input.propertyId,
      categoryId: input.categoryId ?? null,
      name: input.name,
      description: input.description,
      maxGuests: input.maxGuests,
      baseRateCentavos,
      amenities: normalizedAmenities,
      sortOrder: input.sortOrder,
    });

    // Determine deterministic slug or explicit categoryId outside the transaction
    let resolvedCategoryId = input.categoryId;
    if (!resolvedCategoryId) {
      const candidate = slugifyCategoryId(input.name);
      if (candidate) {
        const candidateSnap = await categoriesCol.doc(candidate).get();
        if (!candidateSnap.exists) {
          resolvedCategoryId = candidate;
        }
      }
      if (!resolvedCategoryId) {
        resolvedCategoryId = categoriesCol.doc().id;
      }
    }

    const catRef = categoriesCol.doc(resolvedCategoryId);
    const defaultPlanRef = propRef.collection('ratePlans').doc(`plan_${resolvedCategoryId}_flex`);

    const phase1 = await db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [propRef, catRef, defaultPlanRef];
      if (idemRef) refs.push(idemRef);

      const snaps = await txGetAllSorted(tx, refs);
      if (idemRef) {
        const cached = checkIdempotencySnap<UpsertRoomCategoryResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) {
          return { kind: 'cached' as const, response: cached };
        }
      }

      const propSnap = snaps.get(propRef.path)!;
      if (!propSnap.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }
      const prop = propSnap.data() as PropertyDoc;

      const catSnap = snaps.get(catRef.path)!;
      const existing = catSnap.exists ? (catSnap.data() as RoomCategoryDoc) : null;
      const created = existing === null;
      const physicalRoomCount = existing ? existing.physicalRoomCount : 0;

      const categoryDoc: RoomCategoryDoc = {
        id: resolvedCategoryId!,
        name: input.name,
        description: input.description,
        maxGuests: input.maxGuests,
        baseRateCentavos,
        physicalRoomCount,
        amenities: normalizedAmenities,
        sortOrder: input.sortOrder,
      };

      tx.set(catRef, categoryDoc);

      if (created && !snaps.get(defaultPlanRef.path)!.exists) {
        const defaultPlan: Omit<RatePlanDoc, 'createdAt' | 'updatedAt'> & {
          createdAt: unknown;
          updatedAt: unknown;
        } = {
          id: defaultPlanRef.id,
          propertyId: input.propertyId,
          categoryId: resolvedCategoryId!,
          name: 'Flexible Best Available Rate',
          code: 'FLEX',
          refundable: true,
          freeCancelHoursBeforeCheckIn: 24,
          minAdvanceDays: 0,
          minLengthOfStay: 1,
          rateAdjustmentBps: 10000,
          active: true,
          sortOrder: 1,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };
        tx.set(defaultPlanRef, defaultPlan);
      }

      if (idemRef) {
        writeIdempotencyInProgress(tx, idemRef, {
          key: `cat_upsert_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'upsertRoomCategory',
          requestHash,
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: created ? 'room_category.created' : 'room_category.updated',
        targetPath: catRef.path,
        metadata: {
          categoryId: categoryDoc.id,
          name: categoryDoc.name,
          baseRateCentavos: categoryDoc.baseRateCentavos,
          maxGuests: categoryDoc.maxGuests,
          physicalRoomCount: categoryDoc.physicalRoomCount,
        },
      });

      return {
        kind: 'committed' as const,
        category: categoryDoc,
        created,
        businessDate: prop.businessDate,
      };
    });

    if (phase1.kind === 'cached') {
      return phase1.response;
    }

    const materializedAvailabilityDocs = await materializePropertyAvailability({
      propertyId: input.propertyId,
      startDate: phase1.businessDate,
      horizonDays: MATERIALIZE_HORIZON_DAYS,
      categoryIds: [phase1.category.id],
    });

    const response: UpsertRoomCategoryResponse = {
      category: phase1.category,
      created: phase1.created,
      materializedAvailabilityDocs,
    };

    if (idemRef) {
      await db.runTransaction(async (tx) => {
        writeIdempotencyCompleted(tx, idemRef, {
          key: `cat_upsert_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'upsertRoomCategory',
          requestHash,
          result: response,
        });
      });
    }

    logStructured('info', 'upsertRoomCategory completed', {
      propertyId: input.propertyId,
      operation: 'upsertRoomCategory',
      actorUid: staff.uid,
      actorRole: staff.role,
      count: materializedAvailabilityDocs,
      amountCentavos: phase1.category.baseRateCentavos,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return response;
  },
);

/**
 * Owner/Admin-only callable to delete an unused RoomCategory once zero physical rooms,
 * active bookings, or active holds reference it.
 */
export const deleteRoomCategory = onCall(
  async (request): Promise<DeleteRoomCategoryResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(DeleteRoomCategorySchema, request.data);
    const staff = requireStaff(request, ['owner', 'admin'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const catRef = propRef.collection('roomCategories').doc(input.categoryId);
    const idemRef = input.idempotencyKey
      ? propRef.collection('idempotency').doc(`cat_delete_${input.idempotencyKey}`)
      : null;

    const requestHash = computeRequestHash({
      operation: 'deleteRoomCategory',
      propertyId: input.propertyId,
      categoryId: input.categoryId,
    });

    const [roomsSnap, bookingsSnap, holdsSnap, plansSnap, rulesSnap, availSnap] =
      await Promise.all([
        propRef.collection('rooms').where('categoryId', '==', input.categoryId).get(),
        propRef.collection('bookings').where('categoryId', '==', input.categoryId).get(),
        propRef.collection('holds').where('categoryId', '==', input.categoryId).get(),
        propRef.collection('ratePlans').where('categoryId', '==', input.categoryId).get(),
        propRef.collection('rateCalendars').where('categoryId', '==', input.categoryId).get(),
        propRef.collection('availability').where('categoryId', '==', input.categoryId).get(),
      ]);

    const committed = await db.runTransaction(async (tx): Promise<DeleteRoomCategoryResponse> => {
      const refsToRead: DocumentReference[] = [
        propRef,
        catRef,
        ...plansSnap.docs.map((d) => d.ref),
        ...rulesSnap.docs.map((d) => d.ref),
        ...(idemRef ? [idemRef] : []),
      ];
      const snaps = await txGetAllSorted(tx, refsToRead);

      if (idemRef) {
        const cached = checkIdempotencySnap<DeleteRoomCategoryResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) {
          return cached;
        }
      }

      if (!snaps.get(propRef.path)!.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      const catSnap = snaps.get(catRef.path)!;
      if (!catSnap.exists) {
        throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
      }
      const cat = catSnap.data() as RoomCategoryDoc;

      if (!roomsSnap.empty || cat.physicalRoomCount > 0) {
        throw new HttpsError(
          'failed-precondition',
          `Cannot delete category '${cat.name}': remove or reassign its physical rooms on the Floor Plan first`,
        );
      }

      const hasActiveBooking = bookingsSnap.docs.some((d) => {
        const status = (d.data() as BookingDoc).status;
        return status === 'pending_payment' || status === 'confirmed' || status === 'checked_in';
      });
      if (hasActiveBooking) {
        throw new HttpsError(
          'failed-precondition',
          `Cannot delete category '${cat.name}': active bookings reference this category`,
        );
      }

      const hasActiveHold = holdsSnap.docs.some((d) => (d.data() as HoldDoc).status === 'active');
      if (hasActiveHold) {
        throw new HttpsError(
          'failed-precondition',
          `Cannot delete category '${cat.name}': active holds reference this category`,
        );
      }

      tx.delete(catRef);
      for (const planDoc of plansSnap.docs) {
        if (snaps.get(planDoc.ref.path)?.exists) {
          tx.delete(planDoc.ref);
        }
      }
      for (const ruleDoc of rulesSnap.docs) {
        if (snaps.get(ruleDoc.ref.path)?.exists) {
          tx.delete(ruleDoc.ref);
        }
      }

      const response: DeleteRoomCategoryResponse = {
        categoryId: input.categoryId,
        deleted: true,
      };

      if (idemRef) {
        writeIdempotencyCompleted(tx, idemRef, {
          key: `cat_delete_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'deleteRoomCategory',
          requestHash,
          result: response,
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'room_category.deleted',
        targetPath: catRef.path,
        metadata: {
          categoryId: input.categoryId,
          name: cat.name,
        },
      });

      return response;
    });

    // Clean up uncommitted availability documents outside transaction so total tx writes stay small
    const docsToDelete = availSnap.docs.filter((d) => {
      const data = d.data() as AvailabilityDoc;
      return (data.sold ?? 0) === 0 && (data.activeHolds ?? 0) === 0;
    });
    for (let i = 0; i < docsToDelete.length; i += BATCH_DELETE_LIMIT) {
      const batch = db.batch();
      for (const doc of docsToDelete.slice(i, i + BATCH_DELETE_LIMIT)) {
        batch.delete(doc.ref);
      }
      await batch.commit();
    }

    logStructured('info', 'deleteRoomCategory completed', {
      propertyId: input.propertyId,
      operation: 'deleteRoomCategory',
      actorUid: staff.uid,
      actorRole: staff.role,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return committed;
  },
);
