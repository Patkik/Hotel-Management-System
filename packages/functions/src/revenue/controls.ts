import {
  addDays,
  availabilityDocId,
  DeleteRateCalendarRuleSchema,
  DeleteRatePlanSchema,
  EvaluateRevenueControlsSchema,
  GetRevenueAnalyticsSchema,
  nightsOf,
  parseUtcDateKey,
  UpsertRateCalendarRuleSchema,
  UpsertRatePlanSchema,
  type AvailabilityDoc,
  type BookingDoc,
  type CategoryRevenueAnalyticsRow,
  type DeleteRateCalendarRuleResponse,
  type DeleteRatePlanResponse,
  type EvaluateRevenueControlsResponse,
  type FnbOrderDoc,
  type GetRevenueAnalyticsResponse,
  type RateCalendarDoc,
  type RatePlanDoc,
  type RoomCategoryDoc,
  type UpsertRateCalendarRuleResponse,
  type UpsertRatePlanResponse,
} from '@hms/domain';
import {
  computeRevenueKpis,
  computeTotalRevenueKpis,
  emsrbBookingLimits,
  emsrbProtectionLevels,
  evaluateMultiNightBidPrice,
  phumchusriOverbookingLimit,
  subramanianOverbookingLimit,
} from '@hms/revenue';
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

const MS_PER_DAY = 86_400_000;
const MAX_MATERIALIZE_DAYS = 366;
const MAX_ANALYTICS_DAYS = 92;

function daysBetweenInclusive(startDate: string, endDate: string): number {
  const startMs = parseUtcDateKey(startDate);
  const endMs = parseUtcDateKey(endDate);
  return Math.round((endMs - startMs) / MS_PER_DAY) + 1;
}

export const upsertRateCalendarRule = onCall(
  async (request): Promise<UpsertRateCalendarRuleResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(UpsertRateCalendarRuleSchema, request.data);
    const staff = requireStaff(request, ['owner', 'admin'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const catRef = propRef.collection('roomCategories').doc(input.categoryId);
    const ruleRef = input.ruleId
      ? propRef.collection('rateCalendars').doc(input.ruleId)
      : propRef.collection('rateCalendars').doc();
    const idemRef = input.idempotencyKey
      ? propRef.collection('idempotency').doc(`rc_upsert_${input.idempotencyKey}`)
      : null;

    const requestHash = computeRequestHash({
      operation: 'upsertRateCalendarRule',
      propertyId: input.propertyId,
      ruleId: input.ruleId ?? null,
      categoryId: input.categoryId,
      name: input.name,
      startDate: input.startDate,
      endDate: input.endDate,
      daysOfWeek: input.daysOfWeek ?? null,
      rateCentavos: input.rateCentavos ?? null,
      multiplierBps: input.multiplierBps ?? null,
      priority: input.priority,
    });

    const phase1 = await db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [catRef, ruleRef];
      if (idemRef) refs.push(idemRef);
      const snaps = await txGetAllSorted(tx, refs);

      if (idemRef) {
        const cached = checkIdempotencySnap<UpsertRateCalendarRuleResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) {
          return { kind: 'cached' as const, response: cached };
        }
      }

      if (!snaps.get(catRef.path)!.exists) {
        throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
      }

      const existingSnap = snaps.get(ruleRef.path)!;
      const existing = existingSnap.exists ? (existingSnap.data() as RateCalendarDoc) : null;

      const ruleDoc: RateCalendarDoc = {
        id: ruleRef.id,
        categoryId: input.categoryId,
        name: input.name,
        startDate: input.startDate,
        endDate: input.endDate,
        priority: input.priority,
        ...(input.daysOfWeek !== undefined ? { daysOfWeek: input.daysOfWeek } : {}),
        ...(input.rateCentavos !== undefined ? { rateCentavos: input.rateCentavos } : {}),
        ...(input.multiplierBps !== undefined ? { multiplierBps: input.multiplierBps } : {}),
      };

      tx.set(ruleRef, ruleDoc);

      if (idemRef) {
        writeIdempotencyInProgress(tx, idemRef, {
          key: `rc_upsert_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'upsertRateCalendarRule',
          requestHash,
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'rate_calendar.upserted',
        targetPath: ruleRef.path,
        metadata: {
          ruleId: ruleRef.id,
          categoryId: input.categoryId,
          startDate: input.startDate,
          endDate: input.endDate,
          priority: input.priority,
        },
      });

      const minStart =
        existing && existing.startDate < input.startDate ? existing.startDate : input.startDate;
      const maxEnd =
        existing && existing.endDate > input.endDate ? existing.endDate : input.endDate;
      const categoryIds = Array.from(
        new Set(
          existing && existing.categoryId !== input.categoryId
            ? [existing.categoryId, input.categoryId]
            : [input.categoryId],
        ),
      );

      return {
        kind: 'written' as const,
        minStart,
        maxEnd,
        categoryIds,
      };
    });

    if (phase1.kind === 'cached') {
      return phase1.response;
    }

    const horizonDays = Math.min(
      MAX_MATERIALIZE_DAYS,
      Math.max(1, daysBetweenInclusive(phase1.minStart, phase1.maxEnd)),
    );
    let materializedDocs: number;
    try {
      materializedDocs = await materializePropertyAvailability({
        propertyId: input.propertyId,
        startDate: phase1.minStart,
        horizonDays,
        categoryIds: phase1.categoryIds,
      });
    } catch (err) {
      if (idemRef) {
        await idemRef.delete();
      }
      throw err;
    }

    const response: UpsertRateCalendarRuleResponse = {
      ruleId: ruleRef.id,
      materializedDocs,
    };

    if (idemRef) {
      await db.runTransaction(async (tx) => {
        writeIdempotencyCompleted(tx, idemRef, {
          key: `rc_upsert_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'upsertRateCalendarRule',
          requestHash,
          result: response,
        });
      });
    }

    logStructured('info', 'upsertRateCalendarRule completed', {
      propertyId: input.propertyId,
      operation: 'upsertRateCalendarRule',
      actorUid: staff.uid,
      actorRole: staff.role,
      count: materializedDocs,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return response;
  },
);

export const deleteRateCalendarRule = onCall(
  async (request): Promise<DeleteRateCalendarRuleResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(DeleteRateCalendarRuleSchema, request.data);
    const staff = requireStaff(request, ['owner', 'admin'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const ruleRef = propRef.collection('rateCalendars').doc(input.ruleId);
    const idemRef = input.idempotencyKey
      ? propRef.collection('idempotency').doc(`rc_del_${input.idempotencyKey}`)
      : null;

    const requestHash = computeRequestHash({
      operation: 'deleteRateCalendarRule',
      propertyId: input.propertyId,
      ruleId: input.ruleId,
    });

    const phase1 = await db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [ruleRef];
      if (idemRef) refs.push(idemRef);
      const snaps = await txGetAllSorted(tx, refs);

      if (idemRef) {
        const cached = checkIdempotencySnap<DeleteRateCalendarRuleResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) {
          return { kind: 'cached' as const, response: cached };
        }
      }

      const ruleSnap = snaps.get(ruleRef.path)!;
      if (!ruleSnap.exists) {
        const notFoundRes: DeleteRateCalendarRuleResponse = {
          ruleId: input.ruleId,
          deleted: false,
          materializedDocs: 0,
        };
        if (idemRef) {
          writeIdempotencyCompleted(tx, idemRef, {
            key: `rc_del_${input.idempotencyKey}`,
            uid: staff.uid,
            operation: 'deleteRateCalendarRule',
            requestHash,
            result: notFoundRes,
          });
        }
        return { kind: 'cached' as const, response: notFoundRes };
      }

      const existing = ruleSnap.data() as RateCalendarDoc;
      tx.delete(ruleRef);

      if (idemRef) {
        writeIdempotencyInProgress(tx, idemRef, {
          key: `rc_del_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'deleteRateCalendarRule',
          requestHash,
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'rate_calendar.deleted',
        targetPath: ruleRef.path,
        metadata: {
          ruleId: input.ruleId,
          categoryId: existing.categoryId,
          startDate: existing.startDate,
          endDate: existing.endDate,
        },
      });

      return {
        kind: 'deleted' as const,
        existing,
      };
    });

    if (phase1.kind === 'cached') {
      return phase1.response;
    }

    const horizonDays = Math.min(
      MAX_MATERIALIZE_DAYS,
      Math.max(1, daysBetweenInclusive(phase1.existing.startDate, phase1.existing.endDate)),
    );
    let materializedDocs: number;
    try {
      materializedDocs = await materializePropertyAvailability({
        propertyId: input.propertyId,
        startDate: phase1.existing.startDate,
        horizonDays,
        categoryIds: [phase1.existing.categoryId],
      });
    } catch (err) {
      if (idemRef) {
        await idemRef.delete();
      }
      throw err;
    }

    const response: DeleteRateCalendarRuleResponse = {
      ruleId: input.ruleId,
      deleted: true,
      materializedDocs,
    };

    if (idemRef) {
      await db.runTransaction(async (tx) => {
        writeIdempotencyCompleted(tx, idemRef, {
          key: `rc_del_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'deleteRateCalendarRule',
          requestHash,
          result: response,
        });
      });
    }

    logStructured('info', 'deleteRateCalendarRule completed', {
      propertyId: input.propertyId,
      operation: 'deleteRateCalendarRule',
      actorUid: staff.uid,
      actorRole: staff.role,
      count: materializedDocs,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return response;
  },
);

export const upsertRatePlan = onCall(async (request): Promise<UpsertRatePlanResponse> => {
  const input = parseSchema(UpsertRatePlanSchema, request.data);
  const staff = requireStaff(request, ['owner', 'admin'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const catRef = propRef.collection('roomCategories').doc(input.categoryId);
  const planRef = input.planId
    ? propRef.collection('ratePlans').doc(input.planId)
    : propRef.collection('ratePlans').doc();
  const idemRef = input.idempotencyKey
    ? propRef.collection('idempotency').doc(`rp_upsert_${input.idempotencyKey}`)
    : null;

  const requestHash = computeRequestHash({
    operation: 'upsertRatePlan',
    propertyId: input.propertyId,
    planId: input.planId ?? null,
    categoryId: input.categoryId,
    name: input.name,
    code: input.code,
    refundable: input.refundable,
    freeCancelHoursBeforeCheckIn: input.freeCancelHoursBeforeCheckIn,
    minAdvanceDays: input.minAdvanceDays,
    minLengthOfStay: input.minLengthOfStay,
    rateAdjustmentBps: input.rateAdjustmentBps,
    active: input.active,
    sortOrder: input.sortOrder,
  });

  return db.runTransaction(async (tx) => {
    const refs: DocumentReference[] = [catRef, planRef];
    if (idemRef) refs.push(idemRef);
    const snaps = await txGetAllSorted(tx, refs);

    if (idemRef) {
      const cached = checkIdempotencySnap<UpsertRatePlanResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return cached;
      }
    }

    if (!snaps.get(catRef.path)!.exists) {
      throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
    }

    const existingSnap = snaps.get(planRef.path)!;
    const planData: Record<string, unknown> = {
      id: planRef.id,
      propertyId: input.propertyId,
      categoryId: input.categoryId,
      name: input.name,
      code: input.code,
      refundable: input.refundable,
      freeCancelHoursBeforeCheckIn: input.freeCancelHoursBeforeCheckIn,
      minAdvanceDays: input.minAdvanceDays,
      minLengthOfStay: input.minLengthOfStay,
      rateAdjustmentBps: input.rateAdjustmentBps,
      active: input.active,
      sortOrder: input.sortOrder,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!existingSnap.exists) {
      planData.createdAt = FieldValue.serverTimestamp();
    }

    tx.set(planRef, planData as unknown as RatePlanDoc, { merge: true });

    const response: UpsertRatePlanResponse = { planId: planRef.id };
    if (idemRef) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: `rp_upsert_${input.idempotencyKey}`,
        uid: staff.uid,
        operation: 'upsertRatePlan',
        requestHash,
        result: response,
      });
    }

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'rate_plan.upserted',
      targetPath: planRef.path,
      metadata: {
        planId: planRef.id,
        categoryId: input.categoryId,
        code: input.code,
        rateAdjustmentBps: input.rateAdjustmentBps,
      },
    });

    return response;
  });
});

export const deleteRatePlan = onCall(async (request): Promise<DeleteRatePlanResponse> => {
  const input = parseSchema(DeleteRatePlanSchema, request.data);
  const staff = requireStaff(request, ['owner', 'admin'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const planRef = propRef.collection('ratePlans').doc(input.planId);
  const idemRef = input.idempotencyKey
    ? propRef.collection('idempotency').doc(`rp_del_${input.idempotencyKey}`)
    : null;

  const requestHash = computeRequestHash({
    operation: 'deleteRatePlan',
    propertyId: input.propertyId,
    planId: input.planId,
  });

  return db.runTransaction(async (tx) => {
    const refs: DocumentReference[] = [planRef];
    if (idemRef) refs.push(idemRef);
    const snaps = await txGetAllSorted(tx, refs);

    if (idemRef) {
      const cached = checkIdempotencySnap<DeleteRatePlanResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return cached;
      }
    }

    const planSnap = snaps.get(planRef.path)!;
    const deleted = planSnap.exists;
    if (deleted) {
      tx.delete(planRef);
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'rate_plan.deleted',
        targetPath: planRef.path,
        metadata: { planId: input.planId },
      });
    }

    const response: DeleteRatePlanResponse = { planId: input.planId, deleted };
    if (idemRef) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: `rp_del_${input.idempotencyKey}`,
        uid: staff.uid,
        operation: 'deleteRatePlan',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});

export const evaluateRevenueControls = onCall(
  async (request): Promise<EvaluateRevenueControlsResponse> => {
    const input = parseSchema(EvaluateRevenueControlsSchema, request.data);
    requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const protectionLevels = emsrbProtectionLevels(input.classes);
    const bookingLimits = emsrbBookingLimits(input.capacity, protectionLevels);

    let multiNightBidPrice: EvaluateRevenueControlsResponse['multiNightBidPrice'];
    if (input.nightlyThresholdsCentavos && input.nightlyThresholdsCentavos.length > 0) {
      const bid = evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: input.nightlyThresholdsCentavos,
        stayTotalCentavos:
          input.stayTotalCentavos ??
          input.classes[0]!.fareCentavos * input.nightlyThresholdsCentavos.length,
        minLengthOfStay: input.minLengthOfStay,
      });
      multiNightBidPrice = {
        accepted: bid.accepted,
        totalBidPriceCentavos: bid.totalBidPriceCentavos,
        stayTotalCentavos: bid.stayTotalCentavos,
        marginCentavos: bid.marginCentavos,
      };
    }

    const optIn = input.optInOverbooking ?? false;
    const showProbability = input.showProbability ?? 0.9;
    const maxDeniedRisk = input.maxDeniedRisk ?? 0.05;
    const walkCostCentavos = input.walkCostCentavos ?? 400000;
    const unsoldCostCentavos = input.unsoldCostCentavos ?? 250000;

    const subramanianLimit = subramanianOverbookingLimit({
      capacity: input.capacity,
      showProbability,
      maxDeniedRisk,
      optIn,
    });

    const phumchusriLimit = phumchusriOverbookingLimit({
      capacity: input.capacity,
      showProbability,
      walkCostCentavos,
      unsoldCostCentavos,
      upgradeCapacity: input.upgradeCapacity ?? 0,
      upgradeCostCentavos: input.upgradeCostCentavos,
      optIn,
    });

    const recommendedBuffer = optIn ? Math.max(0, phumchusriLimit - input.capacity) : 0;

    return {
      categoryId: input.categoryId,
      protectionLevels,
      bookingLimits,
      ...(multiNightBidPrice ? { multiNightBidPrice } : {}),
      subramanianOverbookingLimit: subramanianLimit,
      phumchusriOverbookingLimit: phumchusriLimit,
      recommendedBuffer,
    };
  },
);

export const getRevenueAnalytics = onCall(
  async (request): Promise<GetRevenueAnalyticsResponse> => {
    const input = parseSchema(GetRevenueAnalyticsSchema, request.data);
    requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const spanDays = daysBetweenInclusive(input.startDate, input.endDate);
    if (spanDays < 1 || spanDays > MAX_ANALYTICS_DAYS) {
      throw new HttpsError(
        'invalid-argument',
        `Analytics window must be between 1 and ${MAX_ANALYTICS_DAYS} days`,
      );
    }

    const propRef = db.collection('properties').doc(input.propertyId);
    const [catsSnap, availSnap, bookingsSnap, fnbOrdersSnap] = await Promise.all([
      propRef.collection('roomCategories').orderBy('sortOrder').get(),
      propRef
        .collection('availability')
        .where('dateKey', '>=', input.startDate)
        .where('dateKey', '<=', input.endDate)
        .get(),
      propRef.collection('bookings').where('checkOut', '>', input.startDate).get(),
      propRef
        .collection('fnbOrders')
        .where('businessDate', '>=', input.startDate)
        .where('businessDate', '<=', input.endDate)
        .get(),
    ]);

    const categories = catsSnap.docs.map((doc) => ({
      ...(doc.data() as Omit<RoomCategoryDoc, 'id'>),
      id: doc.id,
    })) as RoomCategoryDoc[];

    const availMap = new Map<string, AvailabilityDoc>();
    for (const doc of availSnap.docs) {
      const avail = doc.data() as AvailabilityDoc;
      availMap.set(availabilityDocId(avail.categoryId, avail.dateKey), avail);
    }

    const soldByCategory = new Map<string, number>();
    const revenueByCategory = new Map<string, number>();
    const endExclusive = addDays(input.endDate, 1);
    let nonFnbExtrasRevenueCentavos = 0;

    for (const doc of bookingsSnap.docs) {
      const booking = doc.data() as BookingDoc;
      if (booking.status === 'cancelled' || booking.status === 'no_show') {
        continue;
      }
      if (booking.checkIn >= endExclusive) {
        continue;
      }
      const stayNights = nightsOf(booking.checkIn, booking.checkOut);
      const overlappingNights = stayNights.filter(
        (d) => d >= input.startDate && d <= input.endDate,
      );
      if (overlappingNights.length === 0) {
        continue;
      }

      const extrasTotal = booking.extrasTotalCentavos ?? 0;
      const roomOnlyTotalCentavos = Math.max(0, booking.totalCentavos - extrasTotal);
      for (const extra of booking.folioExtras ?? []) {
        if (
          extra.status === 'active' &&
          !extra.id.startsWith('fnb_') &&
          extra.businessDate >= input.startDate &&
          extra.businessDate <= input.endDate
        ) {
          nonFnbExtrasRevenueCentavos += extra.totalCentavos;
        }
      }

      const avgNightCentavos = Math.floor(roomOnlyTotalCentavos / stayNights.length);
      const remainder = roomOnlyTotalCentavos - avgNightCentavos * stayNights.length;
      let overlappingRevenue = 0;
      for (let idx = 0; idx < stayNights.length; idx++) {
        const d = stayNights[idx]!;
        if (d >= input.startDate && d <= input.endDate) {
          overlappingRevenue += avgNightCentavos + (idx < remainder ? 1 : 0);
        }
      }

      soldByCategory.set(
        booking.categoryId,
        (soldByCategory.get(booking.categoryId) ?? 0) + overlappingNights.length,
      );
      revenueByCategory.set(
        booking.categoryId,
        (revenueByCategory.get(booking.categoryId) ?? 0) + overlappingRevenue,
      );
    }

    let fnbRevenueCentavos = 0;
    for (const doc of fnbOrdersSnap.docs) {
      const order = doc.data() as FnbOrderDoc;
      if (order.status !== 'cancelled') {
        fnbRevenueCentavos += order.totalCentavos;
      }
    }

    const rows: CategoryRevenueAnalyticsRow[] = [];
    let totalPhysicalRoomNights = 0;
    let totalSoldNights = 0;
    let totalRevenueCentavos = 0;

    for (const cat of categories) {
      let physicalRoomNights = 0;
      for (let offset = 0; offset < spanDays; offset++) {
        const dateKey = addDays(input.startDate, offset);
        const avail = availMap.get(availabilityDocId(cat.id, dateKey));
        physicalRoomNights += avail ? Number(avail.physicalRooms ?? 0) : cat.physicalRoomCount;
      }

      const soldNights = soldByCategory.get(cat.id) ?? 0;
      const revenueCentavos = revenueByCategory.get(cat.id) ?? 0;
      const kpis = computeRevenueKpis({
        totalRevenueCentavos: revenueCentavos,
        soldNights,
        physicalRoomNights,
      });

      totalPhysicalRoomNights += physicalRoomNights;
      totalSoldNights += soldNights;
      totalRevenueCentavos += revenueCentavos;

      rows.push({
        categoryId: cat.id,
        categoryName: cat.name,
        physicalRoomNights,
        soldNights,
        occupancyBps: kpis.occupancyBps,
        revenueCentavos,
        adrCentavos: kpis.adrCentavos,
        revparCentavos: kpis.revparCentavos,
      });
    }

    const totalKpis = computeTotalRevenueKpis({
      roomRevenueCentavos: totalRevenueCentavos,
      extrasRevenueCentavos: nonFnbExtrasRevenueCentavos,
      fnbRevenueCentavos,
      operatingExpensesCentavos: 0,
      soldNights: totalSoldNights,
      physicalRoomNights: totalPhysicalRoomNights,
    });

    return {
      propertyId: input.propertyId,
      startDate: input.startDate,
      endDate: input.endDate,
      rows,
      totals: {
        physicalRoomNights: totalPhysicalRoomNights,
        soldNights: totalSoldNights,
        occupancyBps: totalKpis.occupancyBps,
        revenueCentavos: totalRevenueCentavos,
        adrCentavos: totalKpis.adrCentavos,
        revparCentavos: totalKpis.revparCentavos,
        extrasRevenueCentavos: nonFnbExtrasRevenueCentavos,
        fnbRevenueCentavos,
        totalRevenueCentavos: totalKpis.totalRevenueCentavos,
        trevparCentavos: totalKpis.trevparCentavos,
      },
    };
  },
);
