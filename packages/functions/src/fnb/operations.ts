import crypto from 'node:crypto';
import {
  AdvanceFnbOrderStatusSchema,
  assertCentavos,
  computeFnbOrderTotalCentavos,
  CreateFnbOrderSchema,
  CreatePublicRoomServiceOrderSchema,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  GetFnbAnalyticsSchema,
  InvalidFnbTransitionError,
  ListCheckedInRoomChargesSchema,
  parseUtcDateKey,
  RedeemBreakfastEntitlementSchema,
  RequestPublicTrayPickupSchema,
  sumCentavos,
  transitionFnbOrder,
  UpsertFnbMenuItemSchema,
  type AdvanceFnbOrderStatusResponse,
  type BookingDoc,
  type BreakfastRedemptionDoc,
  type CheckedInRoomChargeTarget,
  type CreateFnbOrderResponse,
  type CreatePublicRoomServiceOrderResponse,
  type FnbMenuItemDoc,
  type FnbOrderDoc,
  type FnbOrderItem,
  type FnbTableDoc,
  type FolioExtraItem,
  type GetFnbAnalyticsResponse,
  type ListCheckedInRoomChargesResponse,
  type PaymentMethodHint,
  type PaymentSessionDoc,
  type PropertyDoc,
  type PublicFnbOrderSummary,
  type RatePlanDoc,
  type RedeemBreakfastEntitlementResponse,
  type RequestPublicTrayPickupResponse,
  type RoomDoc,
  type UpsertFnbMenuItemResponse,
} from '@hms/domain';
import { classifyMenuEngineering, computeRevPash } from '@hms/revenue';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { isEmulatorOnly, requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import { logStructured } from '../observability/logger';
import type { CheckoutSessionOutput } from '../payments/gateway';
import { computeBookingPaymentSummary, writeTransactionEntry } from '../payments/ledger';
import { defaultPaymentGateway } from '../payments/paymongoClient';
import { findBookingByStayToken, timestampLikeToMs } from '../payments/sessions';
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

const FNB_STAFF_ROLES = ['owner', 'admin', 'front_desk', 'fnb'] as const;
const MAX_ANALYTICS_DAYS = 92;
const MS_PER_DAY = 86_400_000;
const shouldEnforceAppCheck =
  process.env.HMS_ENFORCE_APP_CHECK === 'true' && !isEmulatorOnly();

function generateFnbOrderNumber(): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `FNB-${token}`;
}

function extractLastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return parts[parts.length - 1] ?? fullName.trim();
}

export function toPublicFnbOrderSummary(order: FnbOrderDoc): PublicFnbOrderSummary {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    channel: order.channel,
    status: order.status,
    settlementMode: order.settlementMode,
    paymentStatus: order.paymentStatus,
    totalCentavos: order.totalCentavos,
    items: order.items,
    checkoutUrl: order.checkoutUrl ?? null,
    trayPickupRequested: Boolean(order.trayPickupRequested),
    trayCollected: order.trayCollectedAt != null,
    createdAtMs: timestampLikeToMs(order.createdAt),
  };
}

function buildBookingFolioExtraForFnb(params: {
  orderId: string;
  orderNumber: string;
  items: readonly FnbOrderItem[];
  totalCentavos: number;
  businessDate: string;
  actorUid: string;
}): FolioExtraItem {
  const nowMs = Date.now();
  const summaryNames = params.items
    .map((item) => `${item.quantity}x ${item.name}`)
    .join(', ')
    .slice(0, 88);
  const label = `${params.orderNumber}: ${summaryNames}`.slice(0, 120);
  return {
    id: `fnb_${params.orderId}`,
    category: 'breakfast',
    label,
    unitPriceCentavos: params.totalCentavos,
    quantity: 1,
    totalCentavos: params.totalCentavos,
    businessDate: params.businessDate,
    status: 'active',
    addedByUid: params.actorUid,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
}

export const upsertFnbMenuItem = onCall(async (request): Promise<UpsertFnbMenuItemResponse> => {
  const startedAt = Date.now();
  const input = parseSchema(UpsertFnbMenuItemSchema, request.data);
  const staff = requireStaff(request, ['owner', 'admin', 'fnb'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const itemRef = input.itemId
    ? propRef.collection('fnbMenu').doc(input.itemId)
    : propRef.collection('fnbMenu').doc();
  const idemRef = input.idempotencyKey
    ? propRef.collection('idempotency').doc(`fnb_menu_${input.idempotencyKey}`)
    : null;

  const requestHash = computeRequestHash({
    operation: 'upsertFnbMenuItem',
    ...input,
  });

  const response = await db.runTransaction(async (tx): Promise<UpsertFnbMenuItemResponse> => {
    const refs: DocumentReference[] = [propRef, itemRef];
    if (idemRef) refs.push(idemRef);
    const snaps = await txGetAllSorted(tx, refs);

    if (idemRef) {
      const cached = checkIdempotencySnap<UpsertFnbMenuItemResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }

    if (!snaps.get(propRef.path)!.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }

    const existingSnap = snaps.get(itemRef.path)!;
    const created = !existingSnap.exists;
    const existing = created ? null : (existingSnap.data() as FnbMenuItemDoc);

    const item: FnbMenuItemDoc = {
      id: itemRef.id,
      propertyId: input.propertyId,
      name: input.name,
      description: input.description ?? existing?.description ?? '',
      category: input.category,
      priceCentavos: assertCentavos(input.priceCentavos),
      foodCostCentavos: assertCentavos(input.foodCostCentavos),
      prepMinutes: input.prepMinutes,
      available: input.available,
      roomServiceEligible: input.roomServiceEligible,
      allergens: input.allergens,
      sortOrder: input.sortOrder ?? existing?.sortOrder ?? 100,
    };

    tx.set(itemRef, {
      ...item,
      createdAt: created ? FieldValue.serverTimestamp() : existing?.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: created ? 'fnb.menu_item_created' : 'fnb.menu_item_updated',
      targetPath: itemRef.path,
      metadata: {
        itemId: item.id,
        available: item.available,
        priceCentavos: item.priceCentavos,
      },
    });

    const result: UpsertFnbMenuItemResponse = { item, created };
    if (idemRef && input.idempotencyKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: input.idempotencyKey,
        uid: staff.uid,
        operation: 'upsertFnbMenuItem',
        requestHash,
        result,
      });
    }
    return result;
  });

  logStructured('info', 'upsertFnbMenuItem completed', {
    propertyId: input.propertyId,
    operation: 'upsertFnbMenuItem',
    actorUid: staff.uid,
    actorRole: staff.role,
    outcome: 'ok',
    durationMs: Date.now() - startedAt,
  });
  return response;
});

export const createFnbOrder = onCall(async (request): Promise<CreateFnbOrderResponse> => {
  const startedAt = Date.now();
  const input = parseSchema(CreateFnbOrderSchema, request.data);
  const staff = requireStaff(request, FNB_STAFF_ROLES, input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const idemKey = `fnb_order_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);
  const orderRef = propRef.collection('fnbOrders').doc();
  const sessionRef =
    input.settlementMode === 'paymongo' ? propRef.collection('paymentSessions').doc() : null;
  const tableRef = input.tableId ? propRef.collection('fnbTables').doc(input.tableId) : null;
  const bookingRef = input.bookingId ? propRef.collection('bookings').doc(input.bookingId) : null;

  const uniqueMenuIds = [...new Set(input.items.map((i) => i.menuItemId))].sort();
  const menuRefs = uniqueMenuIds.map((id) => propRef.collection('fnbMenu').doc(id));

  const requestHash = computeRequestHash({
    operation: 'createFnbOrder',
    propertyId: input.propertyId,
    channel: input.channel,
    tableId: input.tableId ?? null,
    bookingId: input.bookingId ?? null,
    guestName: input.guestName,
    settlementMode: input.settlementMode,
    methodHint: input.methodHint ?? 'qrph',
    items: input.items,
    notes: input.notes ?? null,
  });

  // Pre-read property businessDate and booking roomId so all transactional locks are sorted cleanly.
  const [prePropSnap, preBookingSnap] = await Promise.all([
    propRef.get(),
    bookingRef ? bookingRef.get() : Promise.resolve(null),
  ]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preBookingRoomId = preBookingSnap?.exists
    ? ((preBookingSnap.data() as BookingDoc).roomId ?? null)
    : null;
  const roomRef = preBookingRoomId ? propRef.collection('rooms').doc(preBookingRoomId) : null;

  const phase1 = await db.runTransaction(async (tx) => {
    const auditRef = auditDayRef(propRef, preBusinessDate);
    const readRefs: DocumentReference[] = [idemRef, propRef, auditRef, ...menuRefs];
    if (tableRef) readRefs.push(tableRef);
    if (bookingRef) readRefs.push(bookingRef);
    if (roomRef) readRefs.push(roomRef);

    const snaps = await txGetAllSorted(tx, readRefs);

    const cached = checkIdempotencySnap<CreateFnbOrderResponse>(
      snaps.get(idemRef.path)!,
      requestHash,
    );
    if (cached) {
      return { kind: 'cached' as const, response: cached };
    }

    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const businessDate = (propSnap.data() as PropertyDoc).businessDate;
    await assertBusinessDayNotLocked(tx, propRef, businessDate, snaps);

    // Resolve and validate menu items
    const menuById = new Map<string, FnbMenuItemDoc>();
    for (const ref of menuRefs) {
      const snap = snaps.get(ref.path)!;
      if (!snap.exists) {
        throw new HttpsError('not-found', `Menu item '${ref.id}' does not exist`);
      }
      const item = snap.data() as FnbMenuItemDoc;
      if (!item.available) {
        throw new HttpsError(
          'failed-precondition',
          `Menu item '${item.name}' is currently out of stock (86'd)`,
        );
      }
      menuById.set(ref.id, { ...item, id: ref.id });
    }

    const resolvedItems: FnbOrderItem[] = input.items.map((reqItem) => {
      const menu = menuById.get(reqItem.menuItemId)!;
      const lineTotalCentavos = assertCentavos(menu.priceCentavos * reqItem.quantity);
      return {
        menuItemId: menu.id,
        name: menu.name,
        unitPriceCentavos: menu.priceCentavos,
        quantity: reqItem.quantity,
        lineTotalCentavos,
        ...(reqItem.notes?.trim() ? { notes: reqItem.notes.trim() } : {}),
      };
    });

    const computedTotalCentavos =
      input.settlementMode === 'included_breakfast'
        ? 0
        : computeFnbOrderTotalCentavos(resolvedItems);

    let confirmationCode: string | null = null;
    let roomNumber: string | null = null;
    let booking: BookingDoc | null = null;

    if (bookingRef) {
      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', 'Target booking not found');
      }
      booking = bookingSnap.data() as BookingDoc;
      if (booking.status !== 'checked_in') {
        throw new HttpsError(
          'failed-precondition',
          `Room charges require an active checked-in stay (current status: '${booking.status}')`,
        );
      }
      confirmationCode = booking.confirmationCode;
      if (roomRef) {
        const roomSnap = snaps.get(roomRef.path);
        if (roomSnap?.exists) {
          roomNumber = (roomSnap.data() as RoomDoc).roomNumber;
        }
      }
    }

    if (tableRef) {
      const tableSnap = snaps.get(tableRef.path)!;
      if (!tableSnap.exists) {
        throw new HttpsError('not-found', `Table '${input.tableId}' not found`);
      }
    }

    const orderNumber = generateFnbOrderNumber();
    const orderDoc: FnbOrderDoc = {
      id: orderRef.id,
      propertyId: input.propertyId,
      orderNumber,
      channel: input.channel,
      tableId: input.tableId ?? null,
      bookingId: booking?.id ?? null,
      confirmationCode,
      roomNumber,
      guestName: input.guestName,
      items: resolvedItems,
      totalCentavos: computedTotalCentavos,
      currency: CURRENCY,
      status: 'queued',
      settlementMode: input.settlementMode,
      paymentStatus: input.settlementMode === 'included_breakfast' ? 'paid' : 'unpaid',
      paymentSessionId: sessionRef?.id ?? null,
      checkoutUrl: null,
      businessDate,
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
      trayPickupRequested: false,
      trayCollectedAt: null,
      createdByUid: staff.uid,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    if (input.settlementMode === 'charge_to_room' && booking && bookingRef) {
      const extra = buildBookingFolioExtraForFnb({
        orderId: orderRef.id,
        orderNumber,
        items: resolvedItems,
        totalCentavos: computedTotalCentavos,
        businessDate,
        actorUid: staff.uid,
      });
      const existingExtras = booking.folioExtras ?? [];
      const nextExtras = [...existingExtras, extra];
      const existingExtrasTotal = booking.extrasTotalCentavos ?? 0;
      const roomStayCentavos = Math.max(0, booking.totalCentavos - existingExtrasTotal);
      const nextExtrasTotal = sumCentavos(
        nextExtras.filter((e) => e.status === 'active').map((e) => e.totalCentavos),
      );
      const nextTotalCentavos = sumCentavos([roomStayCentavos, nextExtrasTotal]);
      const summary = computeBookingPaymentSummary({
        totalCentavos: nextTotalCentavos,
        paidCentavos: booking.paidCentavos,
        refundedCentavos: booking.refundedCentavos ?? 0,
      });

      tx.update(bookingRef, {
        folioExtras: nextExtras,
        extrasTotalCentavos: nextExtrasTotal,
        totalCentavos: nextTotalCentavos,
        balanceCentavos: summary.balanceCentavos,
        overpaidCentavos: summary.overpaidCentavos,
        paymentStatus: summary.paymentStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeTransactionEntry(tx, input.propertyId, {
        bookingId: booking.id,
        paymentSessionId: null,
        type: 'fnb_charge',
        direction: 'debit',
        amountCentavos: computedTotalCentavos,
        providerRef: orderNumber,
        reason: `F&B Room Charge (${orderNumber})`,
        actorUid: staff.uid,
        businessDate,
      });
    }

    tx.set(orderRef, {
      ...orderDoc,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (tableRef) {
      tx.update(tableRef, {
        status: 'occupied',
        activeOrderId: orderRef.id,
      });
    }

    enqueueNotificationOutbox(tx, input.propertyId, {
      eventType: 'fnb_order_placed',
      recipientType: 'staff',
      bookingId: booking?.id ?? null,
      sessionId: sessionRef?.id ?? null,
      confirmationCode: confirmationCode ?? orderNumber,
      deliveryPayload: {
        orderNumber,
        channel: input.channel,
        totalCentavos: computedTotalCentavos,
      },
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'fnb.order_created',
      targetPath: orderRef.path,
      metadata: {
        orderNumber,
        channel: input.channel,
        settlementMode: input.settlementMode,
        totalCentavos: computedTotalCentavos,
        bookingId: booking?.id ?? null,
      },
    });

    if (input.settlementMode === 'paymongo' && sessionRef) {
      const methodHint: PaymentMethodHint = input.methodHint ?? 'qrph';
      const reservedSession: Omit<PaymentSessionDoc, 'paidAt' | 'createdAt' | 'updatedAt'> & {
        paidAt: null;
        createdAt: unknown;
        updatedAt: unknown;
      } = {
        id: sessionRef.id,
        propertyId: input.propertyId,
        targetType: 'fnb_order',
        targetId: orderRef.id,
        provider: 'paymongo',
        paymongoSessionId: '',
        methodHint,
        amountCentavos: computedTotalCentavos,
        currency: CURRENCY,
        status: 'creating',
        checkoutUrl: '',
        idempotencyKey: input.idempotencyKey,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      tx.set(sessionRef, reservedSession);
      writeIdempotencyInProgress(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'createFnbOrder',
        requestHash,
      });
      return {
        kind: 'needs_paymongo' as const,
        orderDoc,
        sessionId: sessionRef.id,
        methodHint,
      };
    }

    const immediateResponse: CreateFnbOrderResponse = {
      order: orderDoc,
      paymentSessionId: null,
      checkoutUrl: null,
    };
    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'createFnbOrder',
      requestHash,
      result: immediateResponse,
    });
    return { kind: 'done' as const, response: immediateResponse };
  });

  if (phase1.kind === 'cached' || phase1.kind === 'done') {
    return phase1.response;
  }

  // Phase 2: External PayMongo API v2 checkout session outside Firestore transaction
  let gatewayOutput: CheckoutSessionOutput;
  try {
    gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
      propertyId: input.propertyId,
      sessionId: phase1.sessionId,
      targetType: 'fnb_order',
      targetId: phase1.orderDoc.id,
      amountCentavos: phase1.orderDoc.totalCentavos,
      currency: CURRENCY,
      methodHint: phase1.methodHint,
      description: `Casa Mabini Café ${phase1.orderDoc.orderNumber}`,
    });
  } catch {
    await db.runTransaction(async (tx) => {
      tx.update(sessionRef!, {
        status: 'failed',
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.update(orderRef, {
        status: 'cancelled',
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (tableRef) {
        tx.update(tableRef, { status: 'available', activeOrderId: null });
      }
      tx.delete(idemRef);
    });
    throw new HttpsError('unavailable', 'PayMongo payment gateway unavailable; please retry');
  }

  const finalOrder: FnbOrderDoc = {
    ...phase1.orderDoc,
    paymentSessionId: phase1.sessionId,
    checkoutUrl: gatewayOutput.checkoutUrl,
  };
  const finalResponse: CreateFnbOrderResponse = {
    order: finalOrder,
    paymentSessionId: phase1.sessionId,
    checkoutUrl: gatewayOutput.checkoutUrl,
  };

  await db.runTransaction(async (tx) => {
    tx.update(sessionRef!, {
      status: 'pending',
      paymongoSessionId: gatewayOutput.paymongoSessionId,
      checkoutUrl: gatewayOutput.checkoutUrl,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(orderRef, {
      checkoutUrl: gatewayOutput.checkoutUrl,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'createFnbOrder',
      requestHash,
      result: finalResponse,
    });
  });

  logStructured('info', 'createFnbOrder PayMongo session ready', {
    propertyId: input.propertyId,
    operation: 'createFnbOrder',
    actorUid: staff.uid,
    actorRole: staff.role,
    sessionId: phase1.sessionId,
    amountCentavos: finalOrder.totalCentavos,
    outcome: 'ok',
    durationMs: Date.now() - startedAt,
  });

  return finalResponse;
});

/**
 * Contactless In-Room Dining (Room Service) callable on /stay/[token].
 * Strictly enforces the Staff-Only Room Visualization Firewall by resolving roomNumber
 * server-side for kitchen runners and stripping roomNumber/roomId from the guest response.
 */
export const createPublicRoomServiceOrder = onCall(
  { enforceAppCheck: shouldEnforceAppCheck, consumeAppCheckToken: shouldEnforceAppCheck },
  async (request): Promise<CreatePublicRoomServiceOrderResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(CreatePublicRoomServiceOrderSchema, request.data);
    const { booking: preBooking, propertyId } = await findBookingByStayToken(
      input.stayToken,
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(propertyId);
    const bookingRef = propRef.collection('bookings').doc(preBooking.id);
    const roomRef = preBooking.roomId ? propRef.collection('rooms').doc(preBooking.roomId) : null;
    const idemKey = `pub_rs_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const orderRef = propRef.collection('fnbOrders').doc();
    const sessionRef =
      input.settlementMode === 'paymongo' ? propRef.collection('paymentSessions').doc() : null;

    const uniqueMenuIds = [...new Set(input.items.map((i) => i.menuItemId))].sort();
    const menuRefs = uniqueMenuIds.map((id) => propRef.collection('fnbMenu').doc(id));

    const requestHash = computeRequestHash({
      operation: 'createPublicRoomServiceOrder',
      propertyId,
      bookingId: preBooking.id,
      settlementMode: input.settlementMode,
      methodHint: input.methodHint ?? 'qrph',
      items: input.items,
      notes: input.notes ?? null,
    });

    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', 'Property not found');
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

    const phase1 = await db.runTransaction(async (tx) => {
      const auditRef = auditDayRef(propRef, preBusinessDate);
      const readRefs: DocumentReference[] = [idemRef, propRef, auditRef, bookingRef, ...menuRefs];
      if (roomRef) readRefs.push(roomRef);

      const snaps = await txGetAllSorted(tx, readRefs);

      const cached = checkIdempotencySnap<CreatePublicRoomServiceOrderResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return { kind: 'cached' as const, response: cached };
      }

      const businessDate = (snaps.get(propRef.path)!.data() as PropertyDoc).businessDate;
      await assertBusinessDayNotLocked(tx, propRef, businessDate, snaps);

      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', 'Stay not found');
      }
      const booking = bookingSnap.data() as BookingDoc;
      if (booking.status !== 'checked_in') {
        throw new HttpsError(
          'failed-precondition',
          'In-Room Dining is available only while checked in',
        );
      }

      const menuById = new Map<string, FnbMenuItemDoc>();
      for (const ref of menuRefs) {
        const snap = snaps.get(ref.path)!;
        if (!snap.exists) {
          throw new HttpsError('not-found', `Menu item '${ref.id}' not found`);
        }
        const item = snap.data() as FnbMenuItemDoc;
        if (!item.available) {
          throw new HttpsError(
            'failed-precondition',
            `'${item.name}' is currently sold out`,
          );
        }
        if (!item.roomServiceEligible) {
          throw new HttpsError(
            'failed-precondition',
            `'${item.name}' is not eligible for In-Room Dining`,
          );
        }
        menuById.set(ref.id, { ...item, id: ref.id });
      }

      const resolvedItems: FnbOrderItem[] = input.items.map((reqItem) => {
        const menu = menuById.get(reqItem.menuItemId)!;
        const lineTotalCentavos = assertCentavos(menu.priceCentavos * reqItem.quantity);
        return {
          menuItemId: menu.id,
          name: menu.name,
          unitPriceCentavos: menu.priceCentavos,
          quantity: reqItem.quantity,
          lineTotalCentavos,
          ...(reqItem.notes?.trim() ? { notes: reqItem.notes.trim() } : {}),
        };
      });
      const totalCentavos = computeFnbOrderTotalCentavos(resolvedItems);

      const staffRoomNumber =
        roomRef && snaps.get(roomRef.path)?.exists
          ? (snaps.get(roomRef.path)!.data() as RoomDoc).roomNumber
          : null;

      const orderNumber = generateFnbOrderNumber();
      const orderDoc: FnbOrderDoc = {
        id: orderRef.id,
        propertyId,
        orderNumber,
        channel: 'room_service',
        tableId: null,
        bookingId: booking.id,
        confirmationCode: booking.confirmationCode,
        roomNumber: staffRoomNumber,
        guestName: booking.guest.fullName,
        items: resolvedItems,
        totalCentavos,
        currency: CURRENCY,
        status: 'queued',
        settlementMode: input.settlementMode,
        paymentStatus: 'unpaid',
        paymentSessionId: sessionRef?.id ?? null,
        checkoutUrl: null,
        businessDate,
        ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
        trayPickupRequested: false,
        trayCollectedAt: null,
        createdByUid: 'guest_stay_token',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      let bookingBalanceCentavos = booking.balanceCentavos;

      if (input.settlementMode === 'charge_to_room') {
        const extra = buildBookingFolioExtraForFnb({
          orderId: orderRef.id,
          orderNumber,
          items: resolvedItems,
          totalCentavos,
          businessDate,
          actorUid: 'guest_stay_token',
        });
        const nextExtras = [...(booking.folioExtras ?? []), extra];
        const existingExtrasTotal = booking.extrasTotalCentavos ?? 0;
        const roomStayCentavos = Math.max(0, booking.totalCentavos - existingExtrasTotal);
        const nextExtrasTotal = sumCentavos(
          nextExtras.filter((e) => e.status === 'active').map((e) => e.totalCentavos),
        );
        const nextTotalCentavos = sumCentavos([roomStayCentavos, nextExtrasTotal]);
        const summary = computeBookingPaymentSummary({
          totalCentavos: nextTotalCentavos,
          paidCentavos: booking.paidCentavos,
          refundedCentavos: booking.refundedCentavos ?? 0,
        });
        bookingBalanceCentavos = summary.balanceCentavos;

        tx.update(bookingRef, {
          folioExtras: nextExtras,
          extrasTotalCentavos: nextExtrasTotal,
          totalCentavos: nextTotalCentavos,
          balanceCentavos: summary.balanceCentavos,
          overpaidCentavos: summary.overpaidCentavos,
          paymentStatus: summary.paymentStatus,
          updatedAt: FieldValue.serverTimestamp(),
        });

        writeTransactionEntry(tx, propertyId, {
          bookingId: booking.id,
          paymentSessionId: null,
          type: 'fnb_charge',
          direction: 'debit',
          amountCentavos: totalCentavos,
          providerRef: orderNumber,
          reason: `In-Room Dining (${orderNumber})`,
          actorUid: 'guest_stay_token',
          businessDate,
        });
      }

      tx.set(orderRef, {
        ...orderDoc,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      enqueueNotificationOutbox(tx, propertyId, {
        eventType: 'fnb_order_placed',
        recipientType: 'staff',
        bookingId: booking.id,
        sessionId: sessionRef?.id ?? null,
        confirmationCode: booking.confirmationCode,
        deliveryPayload: {
          orderNumber,
          channel: 'room_service',
          totalCentavos,
        },
      });

      writeAuditLog(tx, propertyId, {
        actorUid: 'guest_stay_token',
        actorRole: 'system',
        action: 'fnb.public_room_service_created',
        targetPath: orderRef.path,
        metadata: {
          orderNumber,
          bookingId: booking.id,
          settlementMode: input.settlementMode,
          totalCentavos,
        },
      });

      if (input.settlementMode === 'paymongo' && sessionRef) {
        const methodHint: PaymentMethodHint = input.methodHint ?? 'qrph';
        tx.set(sessionRef, {
          id: sessionRef.id,
          propertyId,
          targetType: 'fnb_order',
          targetId: orderRef.id,
          provider: 'paymongo',
          paymongoSessionId: '',
          methodHint,
          amountCentavos: totalCentavos,
          currency: CURRENCY,
          status: 'creating',
          checkoutUrl: '',
          idempotencyKey: input.idempotencyKey,
          paidAt: null,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        writeIdempotencyInProgress(tx, idemRef, {
          key: idemKey,
          uid: 'guest_stay_token',
          operation: 'createPublicRoomServiceOrder',
          requestHash,
        });
        return {
          kind: 'needs_paymongo' as const,
          orderDoc,
          sessionId: sessionRef.id,
          methodHint,
          bookingBalanceCentavos,
        };
      }

      const immediateResponse: CreatePublicRoomServiceOrderResponse = {
        order: toPublicFnbOrderSummary(orderDoc),
        paymentSessionId: null,
        checkoutUrl: null,
        bookingBalanceCentavos,
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: 'guest_stay_token',
        operation: 'createPublicRoomServiceOrder',
        requestHash,
        result: immediateResponse,
      });
      return { kind: 'done' as const, response: immediateResponse };
    });

    if (phase1.kind === 'cached' || phase1.kind === 'done') {
      return phase1.response;
    }

    const appOrigin = process.env.APP_BASE_URL ?? 'http://127.0.0.1:3000';
    const returnTo = `/stay/${input.stayToken}?propertyId=${encodeURIComponent(propertyId)}`;

    let gatewayOutput: CheckoutSessionOutput;
    try {
      gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
        propertyId,
        sessionId: phase1.sessionId,
        targetType: 'fnb_order',
        targetId: phase1.orderDoc.id,
        amountCentavos: phase1.orderDoc.totalCentavos,
        currency: CURRENCY,
        methodHint: phase1.methodHint,
        description: `In-Room Dining ${phase1.orderDoc.orderNumber}`,
        successUrl: `${appOrigin}${returnTo}`,
        cancelUrl: `${appOrigin}${returnTo}`,
      });
    } catch {
      await db.runTransaction(async (tx) => {
        tx.update(sessionRef!, { status: 'failed', updatedAt: FieldValue.serverTimestamp() });
        tx.update(orderRef, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
        tx.delete(idemRef);
      });
      throw new HttpsError('unavailable', 'Payment gateway unavailable; please retry');
    }

    const checkoutUrl = gatewayOutput.checkoutUrl.startsWith('/dev/paymongo-simulator/')
      ? `${gatewayOutput.checkoutUrl}?propertyId=${encodeURIComponent(propertyId)}&returnTo=${encodeURIComponent(returnTo)}`
      : gatewayOutput.checkoutUrl;

    const finalResponse: CreatePublicRoomServiceOrderResponse = {
      order: toPublicFnbOrderSummary({ ...phase1.orderDoc, checkoutUrl }),
      paymentSessionId: phase1.sessionId,
      checkoutUrl,
      bookingBalanceCentavos: phase1.bookingBalanceCentavos,
    };

    await db.runTransaction(async (tx) => {
      tx.update(sessionRef!, {
        status: 'pending',
        paymongoSessionId: gatewayOutput.paymongoSessionId,
        checkoutUrl,
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.update(orderRef, {
        checkoutUrl,
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: 'guest_stay_token',
        operation: 'createPublicRoomServiceOrder',
        requestHash,
        result: finalResponse,
      });
    });

    logStructured('info', 'createPublicRoomServiceOrder completed', {
      propertyId,
      operation: 'createPublicRoomServiceOrder',
      actorUid: 'guest_stay_token',
      actorRole: 'system',
      bookingId: preBooking.id,
      amountCentavos: phase1.orderDoc.totalCentavos,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return finalResponse;
  },
);

export const requestPublicTrayPickup = onCall(
  async (request): Promise<RequestPublicTrayPickupResponse> => {
    const input = parseSchema(RequestPublicTrayPickupSchema, request.data);
    const { booking, propertyId } = await findBookingByStayToken(
      input.stayToken,
      input.propertyId,
    );

    const orderRef = db
      .collection('properties')
      .doc(propertyId)
      .collection('fnbOrders')
      .doc(input.orderId);

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) {
        throw new HttpsError('not-found', 'Order not found');
      }
      const order = snap.data() as FnbOrderDoc;
      if (order.bookingId !== booking.id) {
        throw new HttpsError('permission-denied', 'Order does not belong to this stay');
      }
      if (order.status !== 'served') {
        throw new HttpsError(
          'failed-precondition',
          'Tray pickup can only be requested after delivery',
        );
      }
      tx.update(orderRef, {
        trayPickupRequested: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    return { orderId: input.orderId, trayPickupRequested: true };
  },
);

export const advanceFnbOrderStatus = onCall(
  async (request): Promise<AdvanceFnbOrderStatusResponse> => {
    const input = parseSchema(AdvanceFnbOrderStatusSchema, request.data);
    const staff = requireStaff(request, FNB_STAFF_ROLES, input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const orderRef = propRef.collection('fnbOrders').doc(input.orderId);

    const preOrderSnap = await orderRef.get();
    if (!preOrderSnap.exists) {
      throw new HttpsError('not-found', `F&B order '${input.orderId}' not found`);
    }
    const preOrder = preOrderSnap.data() as FnbOrderDoc;
    const tableRef = preOrder.tableId
      ? propRef.collection('fnbTables').doc(preOrder.tableId)
      : null;

    return db.runTransaction(async (tx): Promise<AdvanceFnbOrderStatusResponse> => {
      const refs: DocumentReference[] = tableRef ? [orderRef, tableRef] : [orderRef];
      const snaps = await txGetAllSorted(tx, refs);
      const orderSnap = snaps.get(orderRef.path)!;
      if (!orderSnap.exists) {
        throw new HttpsError('not-found', `F&B order '${input.orderId}' not found`);
      }
      const order = orderSnap.data() as FnbOrderDoc;

      let nextStatus: FnbOrderDoc['status'];
      try {
        nextStatus = transitionFnbOrder(order.status, input.event);
      } catch (err) {
        if (err instanceof InvalidFnbTransitionError) {
          throw new HttpsError('failed-precondition', err.message);
        }
        throw err;
      }

      const updates: Record<string, unknown> = {
        status: nextStatus,
        updatedAt: FieldValue.serverTimestamp(),
      };
      let trayPickupRequested = Boolean(order.trayPickupRequested);
      let trayCollected = order.trayCollectedAt != null;

      if (input.event === 'request_tray_pickup') {
        trayPickupRequested = true;
        updates.trayPickupRequested = true;
      } else if (input.event === 'mark_tray_collected') {
        trayPickupRequested = false;
        trayCollected = true;
        updates.trayPickupRequested = false;
        updates.trayCollectedAt = FieldValue.serverTimestamp();
      }
      if (input.notes?.trim()) {
        updates.notes = input.notes.trim();
      }

      tx.update(orderRef, updates);

      if (tableRef && (nextStatus === 'served' || nextStatus === 'cancelled')) {
        const tableSnap = snaps.get(tableRef.path);
        if (tableSnap?.exists && (tableSnap.data() as FnbTableDoc).activeOrderId === order.id) {
          tx.update(tableRef, {
            status: 'available',
            activeOrderId: null,
          });
        }
      }

      if (nextStatus === 'ready') {
        enqueueNotificationOutbox(tx, input.propertyId, {
          eventType: 'fnb_order_ready',
          recipientType: order.bookingId ? 'guest' : 'staff',
          bookingId: order.bookingId,
          confirmationCode: order.confirmationCode ?? order.orderNumber,
          deliveryPayload: {
            orderNumber: order.orderNumber,
            channel: order.channel,
          },
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: `fnb.order_${input.event}`,
        targetPath: orderRef.path,
        metadata: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          fromStatus: order.status,
          toStatus: nextStatus,
        },
      });

      return {
        orderId: order.id,
        status: nextStatus,
        trayPickupRequested,
        trayCollected,
      };
    });
  },
);

export const redeemBreakfastEntitlement = onCall(
  async (request): Promise<RedeemBreakfastEntitlementResponse> => {
    const input = parseSchema(RedeemBreakfastEntitlementSchema, request.data);
    const staff = requireStaff(request, FNB_STAFF_ROLES, input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const bookingRef = propRef.collection('bookings').doc(input.bookingId);
    const idemKey = `bf_redeem_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);

    const [prePropSnap, preBookingSnap] = await Promise.all([propRef.get(), bookingRef.get()]);
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    if (!preBookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }
    const preBooking = preBookingSnap.data() as BookingDoc;
    const targetDate = input.dateKey ?? (prePropSnap.data() as PropertyDoc).businessDate;
    const redemptionId = `${input.bookingId}_${targetDate}`;
    const redemptionRef = propRef.collection('breakfastRedemptions').doc(redemptionId);
    const ratePlanRef = preBooking.ratePlanId
      ? propRef.collection('ratePlans').doc(preBooking.ratePlanId)
      : null;
    const roomRef = preBooking.roomId ? propRef.collection('rooms').doc(preBooking.roomId) : null;

    const requestHash = computeRequestHash({
      operation: 'redeemBreakfastEntitlement',
      propertyId: input.propertyId,
      bookingId: input.bookingId,
      dateKey: targetDate,
      paxToRedeem: input.paxToRedeem,
      notes: input.notes ?? null,
    });

    return db.runTransaction(async (tx): Promise<RedeemBreakfastEntitlementResponse> => {
      const readRefs: DocumentReference[] = [idemRef, bookingRef, redemptionRef];
      if (ratePlanRef) readRefs.push(ratePlanRef);
      if (roomRef) readRefs.push(roomRef);

      const snaps = await txGetAllSorted(tx, readRefs);

      const cached = checkIdempotencySnap<RedeemBreakfastEntitlementResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', 'Booking not found');
      }
      const booking = bookingSnap.data() as BookingDoc;
      if (booking.status !== 'checked_in') {
        throw new HttpsError(
          'failed-precondition',
          `Breakfast entitlements apply only to checked-in guests (status: '${booking.status}')`,
        );
      }

      const ratePlan =
        ratePlanRef && snaps.get(ratePlanRef.path)?.exists
          ? (snaps.get(ratePlanRef.path)!.data() as RatePlanDoc)
          : null;
      const entitledPax = Math.max(
        1,
        ratePlan?.includedBreakfastPax ?? booking.adults,
      );

      const existingSnap = snaps.get(redemptionRef.path)!;
      const currentRedeemed = existingSnap.exists
        ? ((existingSnap.data() as BreakfastRedemptionDoc).redeemedPax ?? 0)
        : 0;
      const nextRedeemed = currentRedeemed + input.paxToRedeem;

      if (nextRedeemed > entitledPax) {
        throw new HttpsError(
          'failed-precondition',
          `Cannot redeem ${input.paxToRedeem} breakfast pax: only ${Math.max(0, entitledPax - currentRedeemed)} of ${entitledPax} remaining today`,
        );
      }

      const roomNumber =
        roomRef && snaps.get(roomRef.path)?.exists
          ? (snaps.get(roomRef.path)!.data() as RoomDoc).roomNumber
          : null;

      const redemption: BreakfastRedemptionDoc = {
        id: redemptionId,
        propertyId: input.propertyId,
        bookingId: booking.id,
        confirmationCode: booking.confirmationCode,
        roomNumber,
        guestName: booking.guest.fullName,
        dateKey: targetDate,
        entitledPax,
        redeemedPax: nextRedeemed,
        ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
        updatedByUid: staff.uid,
        updatedAt: Date.now(),
      };

      tx.set(redemptionRef, {
        ...redemption,
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'fnb.breakfast_redeemed',
        targetPath: redemptionRef.path,
        metadata: {
          bookingId: booking.id,
          dateKey: targetDate,
          paxToRedeem: input.paxToRedeem,
          redeemedPax: nextRedeemed,
          entitledPax,
        },
      });

      const response: RedeemBreakfastEntitlementResponse = {
        redemption,
        remainingPax: entitledPax - nextRedeemed,
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'redeemBreakfastEntitlement',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

/**
 * Least-privilege operational selector for F&B staff: returns ONLY checked-in stay
 * room numbers, confirmation codes, last names, and daily breakfast entitlement status
 * (zero guest emails, phone numbers, or financial balances).
 */
export const listCheckedInRoomCharges = onCall(
  async (request): Promise<ListCheckedInRoomChargesResponse> => {
    const input = parseSchema(ListCheckedInRoomChargesSchema, request.data);
    requireStaff(request, FNB_STAFF_ROLES, input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const [propSnap, bookingsSnap, roomsSnap, plansSnap] = await Promise.all([
      propRef.get(),
      propRef.collection('bookings').where('status', '==', 'checked_in').get(),
      propRef.collection('rooms').get(),
      propRef.collection('ratePlans').get(),
    ]);
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const businessDate = input.dateKey ?? (propSnap.data() as PropertyDoc).businessDate;

    const redemptionsSnap = await propRef
      .collection('breakfastRedemptions')
      .where('dateKey', '==', businessDate)
      .get();

    const roomNumById = new Map<string, string>();
    for (const d of roomsSnap.docs) {
      const r = d.data() as RoomDoc;
      roomNumById.set(d.id, r.roomNumber);
    }

    const planById = new Map<string, RatePlanDoc>();
    for (const d of plansSnap.docs) {
      planById.set(d.id, d.data() as RatePlanDoc);
    }

    const redeemedByBooking = new Map<string, number>();
    for (const d of redemptionsSnap.docs) {
      const r = d.data() as BreakfastRedemptionDoc;
      redeemedByBooking.set(r.bookingId, r.redeemedPax);
    }

    const targets: CheckedInRoomChargeTarget[] = bookingsSnap.docs
      .map((d) => {
        const b = d.data() as BookingDoc;
        const plan = b.ratePlanId ? planById.get(b.ratePlanId) : undefined;
        const entitledBreakfastPax = Math.max(1, plan?.includedBreakfastPax ?? b.adults);
        return {
          bookingId: d.id,
          confirmationCode: b.confirmationCode,
          roomNumber: b.roomId ? (roomNumById.get(b.roomId) ?? null) : null,
          guestLastName: extractLastName(b.guest.fullName),
          adults: b.adults,
          children: b.children,
          entitledBreakfastPax,
          redeemedBreakfastPax: redeemedByBooking.get(d.id) ?? 0,
        };
      })
      .sort((a, b) => (a.roomNumber ?? 'ZZZ').localeCompare(b.roomNumber ?? 'ZZZ', undefined, { numeric: true }));

    const totalEntitledBreakfastPax = targets.reduce((acc, t) => acc + t.entitledBreakfastPax, 0);
    const totalRedeemedBreakfastPax = targets.reduce((acc, t) => acc + t.redeemedBreakfastPax, 0);

    return {
      businessDate,
      targets,
      totalEntitledBreakfastPax,
      totalRedeemedBreakfastPax,
    };
  },
);

export const getFnbAnalytics = onCall(async (request): Promise<GetFnbAnalyticsResponse> => {
  const input = parseSchema(GetFnbAnalyticsSchema, request.data);
  requireStaff(request, FNB_STAFF_ROLES, input.propertyId);

  const startMs = parseUtcDateKey(input.startDate);
  const endMs = parseUtcDateKey(input.endDate);
  const spanDays = Math.round((endMs - startMs) / MS_PER_DAY) + 1;
  if (spanDays < 1 || spanDays > MAX_ANALYTICS_DAYS) {
    throw new HttpsError(
      'invalid-argument',
      `Analytics window must be between 1 and ${MAX_ANALYTICS_DAYS} days`,
    );
  }

  const operatingHoursPerDay = input.operatingHoursPerDay ?? 14;
  const propRef = db.collection('properties').doc(input.propertyId);
  const [tablesSnap, menuSnap, ordersSnap] = await Promise.all([
    propRef.collection('fnbTables').get(),
    propRef.collection('fnbMenu').get(),
    propRef
      .collection('fnbOrders')
      .where('businessDate', '>=', input.startDate)
      .where('businessDate', '<=', input.endDate)
      .get(),
  ]);

  const totalSeats = tablesSnap.docs.reduce(
    (sum, doc) => sum + Math.max(0, Number((doc.data() as FnbTableDoc).seats ?? 0)),
    0,
  );

  let orderCount = 0;
  let coversServed = 0;
  let fnbRevenueCentavos = 0;
  let roomChargeRevenueCentavos = 0;
  let paymongoRevenueCentavos = 0;
  const unitsByMenuId = new Map<string, number>();

  for (const doc of ordersSnap.docs) {
    const order = doc.data() as FnbOrderDoc;
    if (order.status === 'cancelled') continue;

    orderCount += 1;
    const itemCount = order.items.reduce((acc, i) => acc + i.quantity, 0);
    coversServed += Math.max(1, Math.min(itemCount, 6));
    fnbRevenueCentavos += order.totalCentavos;

    if (order.settlementMode === 'charge_to_room') {
      roomChargeRevenueCentavos += order.totalCentavos;
    } else if (order.settlementMode === 'paymongo') {
      paymongoRevenueCentavos += order.totalCentavos;
    }

    for (const line of order.items) {
      unitsByMenuId.set(
        line.menuItemId,
        (unitsByMenuId.get(line.menuItemId) ?? 0) + line.quantity,
      );
    }
  }

  const revPash = computeRevPash({
    fnbRevenueCentavos,
    totalSeats,
    operatingHours: operatingHoursPerDay * spanDays,
    coversServed,
  });

  const menuInputs = menuSnap.docs.map((doc) => {
    const m = doc.data() as FnbMenuItemDoc;
    return {
      id: doc.id,
      name: m.name,
      priceCentavos: m.priceCentavos,
      foodCostCentavos: m.foodCostCentavos,
      unitsSold: unitsByMenuId.get(doc.id) ?? 0,
    };
  });
  const engineering = classifyMenuEngineering(menuInputs);

  return {
    propertyId: input.propertyId,
    startDate: input.startDate,
    endDate: input.endDate,
    totalSeats,
    availableSeatHours: revPash.availableSeatHours,
    orderCount,
    coversServed,
    fnbRevenueCentavos,
    roomChargeRevenueCentavos,
    paymongoRevenueCentavos,
    revPashCentavos: revPash.revPashCentavos,
    averageCheckCentavos: revPash.averageCheckCentavos,
    seatUtilizationBps: revPash.seatUtilizationBps,
    averageContributionMarginCentavos: engineering.averageContributionMarginCentavos,
    popularityThresholdBps: engineering.popularityThresholdBps,
    menuEngineering: engineering.items.map((item) => ({
      id: item.id,
      name: item.name,
      priceCentavos: item.priceCentavos,
      foodCostCentavos: item.foodCostCentavos,
      unitsSold: item.unitsSold,
      unitContributionMarginCentavos: item.unitContributionMarginCentavos,
      totalRevenueCentavos: item.totalRevenueCentavos,
      totalFoodCostCentavos: item.totalFoodCostCentavos,
      totalContributionMarginCentavos: item.totalContributionMarginCentavos,
      popularityShareBps: item.popularityShareBps,
      quadrant: item.quadrant,
    })),
  };
});

export const DEFAULT_FNB_PROPERTY_ID = DEFAULT_PROPERTY_ID;
