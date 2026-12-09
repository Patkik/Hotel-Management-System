import {
  AcknowledgeShiftHandoverSchema,
  assertCentavos,
  buildDotTourismSummary,
  buildEmergencyMusterList,
  buildUsaliReportCsv,
  buildUsaliSummary,
  CreateShiftHandoverSchema,
  CURRENCY,
  GetGovernanceReportsSchema,
  GetUsaliReportSchema,
  parseUtcDateKey,
  RecordDepartmentExpenseSchema,
  RecordEcoUtilityLogSchema,
  UpsertStayRestrictionSchema,
  type AcknowledgeShiftHandoverResponse,
  type BookingDoc,
  type CreateShiftHandoverResponse,
  type DepartmentExpenseDoc,
  type EcoUtilityLogDoc,
  type EmergencyMusterEntry,
  type EventBookingDoc,
  type FnbOrderDoc,
  type GetGovernanceReportsResponse,
  type GetUsaliReportResponse,
  type PropertyDoc,
  type RecordDepartmentExpenseResponse,
  type RecordEcoUtilityLogResponse,
  type RoomCategoryDoc,
  type RoomDoc,
  type ShiftHandoverDoc,
  type SpaAppointmentDoc,
  type StayRestrictionDoc,
  type UpsertStayRestrictionResponse,
} from '@hms/domain';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import {
  assertBusinessDayNotLocked,
  auditDayRef,
  checkIdempotencySnap,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

export const upsertStayRestriction = onCall(
  async (request): Promise<UpsertStayRestrictionResponse> => {
    const input = parseSchema(UpsertStayRestrictionSchema, request.data);
    const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const docId = `${input.categoryId}_${input.dateKey}`;
    const restRef = propRef.collection('stayRestrictions').doc(docId);

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [propRef, restRef]);
      if (!snaps.get(propRef.path)?.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      const restriction: StayRestrictionDoc = {
        id: docId,
        propertyId: input.propertyId,
        categoryId: input.categoryId,
        dateKey: input.dateKey,
        stopSell: input.stopSell,
        closedToArrival: input.closedToArrival,
        closedToDeparture: input.closedToDeparture,
        minLengthOfStay: input.minLengthOfStay ?? null,
        maxLengthOfStay: input.maxLengthOfStay ?? null,
        minFareCentavos:
          input.minFareCentavos != null ? assertCentavos(input.minFareCentavos) : null,
        updatedByUid: staff.uid,
        updatedAt: null,
      };

      tx.set(
        restRef,
        {
          ...restriction,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'revenue.stay_restriction_upserted',
        targetPath: restRef.path,
        metadata: {
          categoryId: input.categoryId,
          dateKey: input.dateKey,
          stopSell: input.stopSell,
          closedToArrival: input.closedToArrival,
          closedToDeparture: input.closedToDeparture,
        },
      });

      return { restriction: { ...restriction, updatedAt: null } };
    });
  },
);

export const recordDepartmentExpense = onCall(
  async (request): Promise<RecordDepartmentExpenseResponse> => {
    const input = parseSchema(RecordDepartmentExpenseSchema, request.data);
    const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const expRef = propRef.collection('departmentExpenses').doc();
    const idemKey = `usali_exp_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'recordDepartmentExpense',
      propertyId: input.propertyId,
      department: input.department,
      businessDate: input.businessDate,
      description: input.description,
      amountCentavos: input.amountCentavos,
    });

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [
        idemRef,
        propRef,
        auditDayRef(propRef, input.businessDate),
      ]);
      const cached = checkIdempotencySnap<RecordDepartmentExpenseResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      if (!snaps.get(propRef.path)?.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }
      await assertBusinessDayNotLocked(tx, propRef, input.businessDate, snaps);

      const expense: DepartmentExpenseDoc = {
        id: expRef.id,
        propertyId: input.propertyId,
        department: input.department,
        businessDate: input.businessDate,
        description: input.description,
        amountCentavos: assertCentavos(input.amountCentavos),
        currency: CURRENCY,
        vendorName: input.vendorName ?? null,
        recordedByUid: staff.uid,
        createdAt: null,
      };

      tx.set(expRef, {
        ...expense,
        createdAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'usali.expense_recorded',
        targetPath: expRef.path,
        metadata: {
          department: input.department,
          businessDate: input.businessDate,
          amountCentavos: expense.amountCentavos,
        },
      });

      const response: RecordDepartmentExpenseResponse = {
        expense: { ...expense, createdAt: null },
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'recordDepartmentExpense',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

export const getUsaliReport = onCall(async (request): Promise<GetUsaliReportResponse> => {
  const input = parseSchema(GetUsaliReportSchema, request.data);
  requireStaff(request, ['admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const [catsSnap, bookingsSnap, fnbSnap, spaSnap, eventsSnap, expensesSnap] = await Promise.all([
    propRef.collection('roomCategories').get(),
    propRef.collection('bookings').get(),
    propRef
      .collection('fnbOrders')
      .where('businessDate', '>=', input.startDate)
      .where('businessDate', '<=', input.endDate)
      .get(),
    propRef
      .collection('spaAppointments')
      .where('dateKey', '>=', input.startDate)
      .where('dateKey', '<=', input.endDate)
      .get(),
    propRef
      .collection('eventBookings')
      .where('dateKey', '>=', input.startDate)
      .where('dateKey', '<=', input.endDate)
      .get(),
    propRef
      .collection('departmentExpenses')
      .where('businessDate', '>=', input.startDate)
      .where('businessDate', '<=', input.endDate)
      .get(),
  ]);

  const startMs = parseUtcDateKey(input.startDate);
  const endMs = parseUtcDateKey(input.endDate);
  const daysCount = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
  const totalPhysicalRooms = catsSnap.docs.reduce(
    (acc, d) => acc + ((d.data() as RoomCategoryDoc).physicalRoomCount ?? 0),
    0,
  );
  const availableRoomNights = totalPhysicalRooms * daysCount;

  let roomsCentavos = 0;
  let otherCentavos = 0;

  for (const doc of bookingsSnap.docs) {
    const bk = doc.data() as BookingDoc;
    if (bk.status === 'cancelled' || bk.status === 'no_show') continue;
    if (bk.checkIn > input.endDate || bk.checkOut <= input.startDate) continue;
    const extras = bk.extrasTotalCentavos ?? 0;
    const roomPortion = Math.max(0, bk.totalCentavos - extras);
    roomsCentavos = assertCentavos(roomsCentavos + roomPortion);
    // Non-F&B/non-Spa folio extras go to Other Operated (avoid double-counting F&B/Spa orders)
    for (const ex of bk.folioExtras ?? []) {
      if (ex.status !== 'active') continue;
      if (ex.id.startsWith('fnb_') || ex.id.startsWith('spa_')) continue;
      otherCentavos = assertCentavos(otherCentavos + ex.totalCentavos);
    }
  }

  let fnbCentavos = 0;
  for (const doc of fnbSnap.docs) {
    const ord = doc.data() as FnbOrderDoc;
    if (ord.status === 'cancelled') continue;
    fnbCentavos = assertCentavos(fnbCentavos + ord.totalCentavos);
  }

  let spaCentavos = 0;
  for (const doc of spaSnap.docs) {
    const app = doc.data() as SpaAppointmentDoc;
    if (app.status === 'cancelled' || app.status === 'no_show') continue;
    spaCentavos = assertCentavos(spaCentavos + app.priceCentavos);
  }

  let eventsCentavos = 0;
  for (const doc of eventsSnap.docs) {
    const ev = doc.data() as EventBookingDoc;
    if (ev.status === 'cancelled') continue;
    eventsCentavos = assertCentavos(eventsCentavos + ev.totalCentavos);
  }

  const expenses = expensesSnap.docs.map((d) => {
    const data = d.data() as DepartmentExpenseDoc;
    return {
      department: data.department,
      amountCentavos: data.amountCentavos,
    };
  });

  const summary = buildUsaliSummary({
    propertyId: input.propertyId,
    startDate: input.startDate,
    endDate: input.endDate,
    availableRoomNights,
    revenues: {
      roomsCentavos,
      fnbCentavos,
      spaCentavos,
      eventsCentavos,
      otherCentavos,
    },
    expenses,
  });

  return {
    summary,
    csvContent: buildUsaliReportCsv(summary),
  };
});

export const createShiftHandover = onCall(
  async (request): Promise<CreateShiftHandoverResponse> => {
    const input = parseSchema(CreateShiftHandoverSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const handoverRef = propRef.collection('shiftHandovers').doc();
    const idemKey = `shift_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'createShiftHandover',
      propertyId: input.propertyId,
      shift: input.shift,
      summary: input.summary,
    });

    const tokenData = (request.auth?.token ?? {}) as { name?: string; email?: string };
    const authorName = tokenData.name ?? tokenData.email ?? staff.uid;

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [idemRef, propRef]);
      const cached = checkIdempotencySnap<CreateShiftHandoverResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      const propSnap = snaps.get(propRef.path)!;
      if (!propSnap.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }
      const property = propSnap.data() as PropertyDoc;

      const handover: ShiftHandoverDoc = {
        id: handoverRef.id,
        propertyId: input.propertyId,
        businessDate: property.businessDate,
        shift: input.shift,
        authorUid: staff.uid,
        authorName,
        summary: input.summary,
        pendingIssues: input.pendingIssues,
        vipNotes: input.vipNotes ?? '',
        acknowledgedByUid: null,
        acknowledgedByName: null,
        acknowledgedAt: null,
        createdAt: null,
      };

      tx.set(handoverRef, {
        ...handover,
        createdAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'operations.shift_handover_created',
        targetPath: handoverRef.path,
        metadata: {
          businessDate: property.businessDate,
          shift: input.shift,
          pendingIssuesCount: input.pendingIssues.length,
        },
      });

      const response: CreateShiftHandoverResponse = {
        handover: { ...handover, createdAt: null },
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'createShiftHandover',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

export const acknowledgeShiftHandover = onCall(
  async (request): Promise<AcknowledgeShiftHandoverResponse> => {
    const input = parseSchema(AcknowledgeShiftHandoverSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const handoverRef = propRef.collection('shiftHandovers').doc(input.handoverId);
    const tokenData = (request.auth?.token ?? {}) as { name?: string; email?: string };
    const ackName = tokenData.name ?? tokenData.email ?? staff.uid;

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [handoverRef]);
      const snap = snaps.get(handoverRef.path)!;
      if (!snap.exists) {
        throw new HttpsError('not-found', `Shift handover '${input.handoverId}' not found`);
      }
      const existing = snap.data() as ShiftHandoverDoc;
      tx.update(handoverRef, {
        acknowledgedByUid: staff.uid,
        acknowledgedByName: ackName,
        acknowledgedAt: FieldValue.serverTimestamp(),
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'operations.shift_handover_acknowledged',
        targetPath: handoverRef.path,
        metadata: {
          businessDate: existing.businessDate,
          shift: existing.shift,
        },
      });

      return {
        handover: {
          ...existing,
          acknowledgedByUid: staff.uid,
          acknowledgedByName: ackName,
          acknowledgedAt: null,
          createdAt: null,
        },
      };
    });
  },
);

export const recordEcoUtilityLog = onCall(
  async (request): Promise<RecordEcoUtilityLogResponse> => {
    const input = parseSchema(RecordEcoUtilityLogSchema, request.data);
    const staff = requireStaff(
      request,
      ['front_desk', 'admin', 'owner', 'housekeeping'],
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(input.propertyId);
    const logRef = propRef.collection('ecoLogs').doc(input.dateKey);

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [propRef, logRef]);
      if (!snaps.get(propRef.path)?.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      const log: EcoUtilityLogDoc = {
        id: input.dateKey,
        propertyId: input.propertyId,
        dateKey: input.dateKey,
        electricityKwhTenths: input.electricityKwhTenths,
        waterLiters: input.waterLiters,
        foodWasteGrams: input.foodWasteGrams,
        linenReuseRoomsCount: input.linenReuseRoomsCount,
        notes: input.notes ?? '',
        recordedByUid: staff.uid,
        createdAt: null,
      };

      tx.set(
        logRef,
        {
          ...log,
          createdAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'governance.eco_log_recorded',
        targetPath: logRef.path,
        metadata: {
          dateKey: input.dateKey,
          electricityKwhTenths: input.electricityKwhTenths,
          waterLiters: input.waterLiters,
          foodWasteGrams: input.foodWasteGrams,
        },
      });

      return { log: { ...log, createdAt: null } };
    });
  },
);

export const getGovernanceReports = onCall(
  async (request): Promise<GetGovernanceReportsResponse> => {
    const input = parseSchema(GetGovernanceReportsSchema, request.data);
    requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const [catsSnap, roomsSnap, bookingsSnap, ecoSnap] = await Promise.all([
      propRef.collection('roomCategories').get(),
      propRef.collection('rooms').get(),
      propRef.collection('bookings').get(),
      propRef
        .collection('ecoLogs')
        .where('dateKey', '>=', input.startDate)
        .where('dateKey', '<=', input.endDate)
        .get(),
    ]);

    const roomById = new Map<string, RoomDoc>();
    for (const d of roomsSnap.docs) {
      roomById.set(d.id, d.data() as RoomDoc);
    }

    const musterEntries: EmergencyMusterEntry[] = [];
    const dotBookings: Array<{
      nights: number;
      adults: number;
      children: number;
      nationality?: string | null;
    }> = [];

    for (const d of bookingsSnap.docs) {
      const bk = d.data() as BookingDoc;
      if (bk.status === 'checked_in') {
        const room = bk.roomId ? roomById.get(bk.roomId) : undefined;
        musterEntries.push({
          bookingId: bk.id,
          confirmationCode: bk.confirmationCode,
          roomNumber: room?.roomNumber ?? 'UNASSIGNED',
          floorNumber: room?.floorNumber ?? 0,
          guestName: bk.guest.fullName,
          phone: bk.guest.phone,
          adults: bk.adults,
          children: bk.children,
          checkOut: bk.checkOut,
        });
      }
      if (
        (bk.status === 'confirmed' || bk.status === 'checked_in' || bk.status === 'checked_out') &&
        bk.checkIn <= input.endDate &&
        bk.checkOut > input.startDate
      ) {
        dotBookings.push({
          nights: bk.nights,
          adults: bk.adults,
          children: bk.children,
          nationality: bk.guestNationality ?? 'PH',
        });
      }
    }

    const startMs = parseUtcDateKey(input.startDate);
    const endMs = parseUtcDateKey(input.endDate);
    const daysCount = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
    const totalPhysicalRooms = catsSnap.docs.reduce(
      (acc, d) => acc + ((d.data() as RoomCategoryDoc).physicalRoomCount ?? 0),
      0,
    );

    const ecoTotals = {
      electricityKwhTenths: 0,
      waterLiters: 0,
      foodWasteGrams: 0,
      linenReuseRoomsCount: 0,
      daysLogged: ecoSnap.size,
    };
    for (const d of ecoSnap.docs) {
      const log = d.data() as EcoUtilityLogDoc;
      ecoTotals.electricityKwhTenths += log.electricityKwhTenths;
      ecoTotals.waterLiters += log.waterLiters;
      ecoTotals.foodWasteGrams += log.foodWasteGrams;
      ecoTotals.linenReuseRoomsCount += log.linenReuseRoomsCount;
    }

    return {
      generatedAtIso: new Date().toISOString(),
      muster: buildEmergencyMusterList(musterEntries),
      dotTourism: buildDotTourismSummary({
        startDate: input.startDate,
        endDate: input.endDate,
        availableRoomNights: totalPhysicalRooms * daysCount,
        bookings: dotBookings,
      }),
      ecoTotals,
    };
  },
);
