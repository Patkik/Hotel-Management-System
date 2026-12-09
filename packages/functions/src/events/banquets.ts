import crypto from 'node:crypto';
import {
  assertCentavos,
  computeBeoTotalCentavos,
  CreateEventBookingSchema,
  CURRENCY,
  functionSpaceSlotDocId,
  GetEventYieldAnalyticsSchema,
  parseUtcDateKey,
  UpdateEventBookingStatusSchema,
  type CreateEventBookingResponse,
  type EventBeoItem,
  type EventBookingDoc,
  type FunctionSpaceDoc,
  type FunctionSpaceSlot,
  type GetEventYieldAnalyticsResponse,
  type PaymentMethodHint,
  type PaymentSessionDoc,
  type PropertyDoc,
  type UpdateEventBookingStatusResponse,
} from '@hms/domain';
import { computeRevPasm } from '@hms/revenue';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import type { CheckoutSessionOutput } from '../payments/gateway';
import { defaultPaymentGateway } from '../payments/paymongoClient';
import {
  assertBusinessDayNotLocked,
  auditDayRef,
  checkIdempotencySnap,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
  writeIdempotencyInProgress,
} from '../transactions/slotLock';

function makeEventNumber(): string {
  return `EV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function lockSlotsFor(slot: FunctionSpaceSlot): FunctionSpaceSlot[] {
  if (slot === 'full_day') {
    return ['morning', 'afternoon', 'evening', 'full_day'];
  }
  return [slot, 'full_day'];
}

function ownedSlotsFor(slot: FunctionSpaceSlot): FunctionSpaceSlot[] {
  if (slot === 'full_day') {
    return ['morning', 'afternoon', 'evening', 'full_day'];
  }
  return [slot];
}

export const createEventBooking = onCall(
  async (request): Promise<CreateEventBookingResponse> => {
    const input = parseSchema(CreateEventBookingSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const spaceRef = propRef.collection('functionSpaces').doc(input.spaceId);
    const eventRef = propRef.collection('eventBookings').doc();
    const sessionRef =
      input.settlementMode === 'paymongo' ? propRef.collection('paymentSessions').doc() : null;
    const idemKey = `evt_create_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);

    const requestHash = computeRequestHash({
      operation: 'createEventBooking',
      propertyId: input.propertyId,
      spaceId: input.spaceId,
      dateKey: input.dateKey,
      slot: input.slot,
      eventName: input.eventName,
      settlementMode: input.settlementMode,
    });

    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

    const checkSlotIds = lockSlotsFor(input.slot).map((s) =>
      functionSpaceSlotDocId(input.spaceId, input.dateKey, s),
    );
    const checkSlotRefs = checkSlotIds.map((id) => propRef.collection('functionSpaceSlots').doc(id));
    const ownedSlotIds = ownedSlotsFor(input.slot).map((s) =>
      functionSpaceSlotDocId(input.spaceId, input.dateKey, s),
    );
    const ownedSlotRefs = ownedSlotIds.map((id) => propRef.collection('functionSpaceSlots').doc(id));

    const methodHint: PaymentMethodHint = input.methodHint ?? 'checkout_session';

    const phase1 = await db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [
        idemRef,
        propRef,
        spaceRef,
        auditDayRef(propRef, preBusinessDate),
        ...checkSlotRefs,
      ]);

      const cached = checkIdempotencySnap<CreateEventBookingResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return { kind: 'cached' as const, response: cached };
      }

      const property = snaps.get(propRef.path)!.data() as PropertyDoc;
      await assertBusinessDayNotLocked(tx, propRef, property.businessDate, snaps);

      const spaceSnap = snaps.get(spaceRef.path)!;
      if (!spaceSnap.exists) {
        throw new HttpsError('not-found', `Function space '${input.spaceId}' not found`);
      }
      const space = spaceSnap.data() as FunctionSpaceDoc;
      if (!space.active) {
        throw new HttpsError('failed-precondition', `Function space '${space.name}' is inactive`);
      }
      if (input.guestCount > space.maxCapacityPax) {
        throw new HttpsError(
          'failed-precondition',
          `Guest count (${input.guestCount}) exceeds ${space.name} max capacity (${space.maxCapacityPax})`,
        );
      }

      for (const sRef of checkSlotRefs) {
        if (snaps.get(sRef.path)?.exists) {
          throw new HttpsError(
            'failed-precondition',
            `${space.name} is already booked for ${input.dateKey} (${input.slot})`,
          );
        }
      }

      const spaceRentalCentavos = assertCentavos(
        input.slot === 'full_day' ? space.fullDayRateCentavos : space.halfDayRateCentavos,
      );
      const beoItems: EventBeoItem[] = input.beoItems.map((item) => ({
        label: item.label,
        quantity: item.quantity,
        unitPriceCentavos: assertCentavos(item.unitPriceCentavos),
        lineTotalCentavos: assertCentavos(item.quantity * item.unitPriceCentavos),
      }));
      const totalCentavos = computeBeoTotalCentavos(spaceRentalCentavos, input.beoItems);
      const eventNumber = makeEventNumber();

      const eventBooking: EventBookingDoc = {
        id: eventRef.id,
        propertyId: input.propertyId,
        eventNumber,
        spaceId: space.id,
        spaceName: space.name,
        eventName: input.eventName,
        organizerName: input.organizerName,
        organizerEmail: input.organizerEmail.toLowerCase(),
        organizerPhone: input.organizerPhone,
        dateKey: input.dateKey,
        slot: input.slot,
        guestCount: input.guestCount,
        spaceRentalCentavos,
        beoItems,
        totalCentavos,
        paidCentavos: 0,
        balanceCentavos: totalCentavos,
        currency: CURRENCY,
        status: input.settlementMode === 'invoice' ? 'confirmed' : 'tentative',
        paymentStatus: 'unpaid',
        paymentSessionId: sessionRef?.id ?? null,
        checkoutUrl: null,
        notes: input.notes ?? '',
        createdByUid: staff.uid,
        createdAt: null,
        updatedAt: null,
      };

      tx.set(eventRef, {
        ...eventBooking,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      for (const [idx, sRef] of ownedSlotRefs.entries()) {
        const slotKey = ownedSlotsFor(input.slot)[idx]!;
        tx.set(sRef, {
          id: sRef.id,
          spaceId: space.id,
          dateKey: input.dateKey,
          slot: slotKey,
          eventBookingId: eventRef.id,
        });
      }

      if (sessionRef) {
        const sessionDoc: Omit<PaymentSessionDoc, 'paidAt' | 'createdAt' | 'updatedAt'> & {
          paidAt: null;
          createdAt: unknown;
          updatedAt: unknown;
        } = {
          id: sessionRef.id,
          propertyId: input.propertyId,
          targetType: 'event_booking',
          targetId: eventRef.id,
          provider: 'paymongo',
          paymongoSessionId: '',
          methodHint,
          amountCentavos: totalCentavos,
          currency: CURRENCY,
          status: 'creating',
          checkoutUrl: '',
          idempotencyKey: idemKey,
          paidAt: null,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };
        tx.set(sessionRef, sessionDoc);
        writeIdempotencyInProgress(tx, idemRef, {
          key: idemKey,
          uid: staff.uid,
          operation: 'createEventBooking',
          requestHash,
        });
        return {
          kind: 'needs_gateway' as const,
          eventBooking: { ...eventBooking, createdAt: null, updatedAt: null },
          totalCentavos,
          description: `Event ${eventNumber}: ${input.eventName} (${space.name})`,
        };
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'events.booking_created',
        targetPath: eventRef.path,
        metadata: {
          eventNumber,
          spaceId: space.id,
          dateKey: input.dateKey,
          slot: input.slot,
          totalCentavos,
        },
      });

      const response: CreateEventBookingResponse = {
        eventBooking: { ...eventBooking, createdAt: null, updatedAt: null },
        paymentSessionId: null,
        checkoutUrl: null,
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'createEventBooking',
        requestHash,
        result: response,
      });
      return { kind: 'done' as const, response };
    });

    if (phase1.kind === 'cached' || phase1.kind === 'done') {
      return phase1.response;
    }

    let gatewayOut: CheckoutSessionOutput;
    try {
      gatewayOut = await defaultPaymentGateway.createCheckoutSession({
        propertyId: input.propertyId,
        sessionId: sessionRef!.id,
        targetType: 'event_booking',
        targetId: eventRef.id,
        amountCentavos: phase1.totalCentavos,
        currency: CURRENCY,
        methodHint,
        description: phase1.description,
      });
    } catch (err) {
      await db.runTransaction(async (tx) => {
        tx.update(sessionRef!, { status: 'failed', updatedAt: FieldValue.serverTimestamp() });
        tx.delete(idemRef);
      });
      throw new HttpsError(
        'unavailable',
        err instanceof Error ? err.message : 'Failed to create PayMongo session for event booking',
      );
    }

    const finalResponse: CreateEventBookingResponse = {
      eventBooking: {
        ...phase1.eventBooking,
        paymentSessionId: sessionRef!.id,
        checkoutUrl: gatewayOut.checkoutUrl,
      },
      paymentSessionId: sessionRef!.id,
      checkoutUrl: gatewayOut.checkoutUrl,
    };

    await db.runTransaction(async (tx) => {
      tx.update(sessionRef!, {
        paymongoSessionId: gatewayOut.paymongoSessionId,
        checkoutUrl: gatewayOut.checkoutUrl,
        status: 'pending',
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.update(eventRef, {
        checkoutUrl: gatewayOut.checkoutUrl,
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'events.booking_created',
        targetPath: eventRef.path,
        metadata: {
          eventNumber: phase1.eventBooking.eventNumber,
          spaceId: phase1.eventBooking.spaceId,
          totalCentavos: phase1.totalCentavos,
          paymentSessionId: sessionRef!.id,
        },
      });
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'createEventBooking',
        requestHash,
        result: finalResponse,
      });
    });

    return finalResponse;
  },
);

export const updateEventBookingStatus = onCall(
  async (request): Promise<UpdateEventBookingStatusResponse> => {
    const input = parseSchema(UpdateEventBookingStatusSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const eventRef = propRef.collection('eventBookings').doc(input.eventBookingId);
    const preSnap = await eventRef.get();
    if (!preSnap.exists) {
      throw new HttpsError('not-found', `Event booking '${input.eventBookingId}' not found`);
    }
    const preEvent = preSnap.data() as EventBookingDoc;
    const ownedSlotRefs = ownedSlotsFor(preEvent.slot).map((s) =>
      propRef
        .collection('functionSpaceSlots')
        .doc(functionSpaceSlotDocId(preEvent.spaceId, preEvent.dateKey, s)),
    );

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [eventRef, ...ownedSlotRefs]);
      const snap = snaps.get(eventRef.path)!;
      if (!snap.exists) {
        throw new HttpsError('not-found', `Event booking '${input.eventBookingId}' not found`);
      }
      const existing = snap.data() as EventBookingDoc;

      if (input.status === 'cancelled' && existing.status !== 'cancelled') {
        for (const sRef of ownedSlotRefs) {
          if (snaps.get(sRef.path)?.exists) {
            tx.delete(sRef);
          }
        }
      }

      const nextNotes = input.notes
        ? `${existing.notes ?? ''}\n${input.notes}`.trim()
        : (existing.notes ?? '');

      tx.update(eventRef, {
        status: input.status,
        notes: nextNotes,
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (input.status === 'confirmed') {
        enqueueNotificationOutbox(tx, input.propertyId, {
          eventType: 'event_booking_confirmed',
          recipientType: 'guest',
          deliveryPayload: {
            eventNumber: existing.eventNumber,
            eventName: existing.eventName,
            dateKey: existing.dateKey,
          },
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'events.status_updated',
        targetPath: eventRef.path,
        metadata: {
          eventNumber: existing.eventNumber,
          fromStatus: existing.status,
          toStatus: input.status,
        },
      });

      return {
        eventBooking: {
          ...existing,
          status: input.status,
          notes: nextNotes,
          createdAt: null,
          updatedAt: null,
        },
      };
    });
  },
);

export const getEventYieldAnalytics = onCall(
  async (request): Promise<GetEventYieldAnalyticsResponse> => {
    const input = parseSchema(GetEventYieldAnalyticsSchema, request.data);
    requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const [spacesSnap, eventsSnap] = await Promise.all([
      propRef.collection('functionSpaces').get(),
      propRef
        .collection('eventBookings')
        .where('dateKey', '>=', input.startDate)
        .where('dateKey', '<=', input.endDate)
        .get(),
    ]);

    const activeSpaces = spacesSnap.docs
      .map((d) => d.data() as FunctionSpaceDoc)
      .filter((s) => s.active);
    const totalSpaceSqm = activeSpaces.reduce((acc, s) => acc + s.areaSqm, 0);

    const startMs = parseUtcDateKey(input.startDate);
    const endMs = parseUtcDateKey(input.endDate);
    const daysCount = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);

    let eventCount = 0;
    let totalEventRevenueCentavos = 0;
    let bookedSlotUnits = 0;

    for (const doc of eventsSnap.docs) {
      const ev = doc.data() as EventBookingDoc;
      if (ev.status === 'cancelled') continue;
      eventCount += 1;
      totalEventRevenueCentavos = assertCentavos(totalEventRevenueCentavos + ev.totalCentavos);
      bookedSlotUnits += ev.slot === 'full_day' ? 3 : 1;
    }

    const availableSlotUnits = Math.max(1, activeSpaces.length * daysCount * 3);
    const utilizationBps = Math.min(
      10_000,
      Math.round((bookedSlotUnits * 10_000) / availableSlotUnits),
    );
    const revPasm = computeRevPasm({
      eventRevenueCentavos: totalEventRevenueCentavos,
      areaSqm: Math.max(1, totalSpaceSqm),
      daysInPeriod: daysCount,
      bookedSlots: bookedSlotUnits,
      availableSlots: availableSlotUnits,
    });

    return {
      propertyId: input.propertyId,
      startDate: input.startDate,
      endDate: input.endDate,
      totalSpaceSqm,
      eventCount,
      totalEventRevenueCentavos,
      revPasmCentavos: revPasm.revPasmCentavos,
      utilizationBps,
    };
  },
);
