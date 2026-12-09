import {
  assertCentavos,
  LogMinibarConsumptionSchema,
  RecordStockMovementSchema,
  UpsertStockItemSchema,
  type BookingDoc,
  type FolioExtraItem,
  type LogMinibarConsumptionResponse,
  type PropertyDoc,
  type RecordStockMovementResponse,
  type StockItemDoc,
  type StockMovementDoc,
  type UpsertStockItemResponse,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { computeBookingPaymentSummary, writeTransactionEntry } from '../payments/ledger';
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

export const upsertStockItem = onCall(async (request): Promise<UpsertStockItemResponse> => {
  const input = parseSchema(UpsertStockItemSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const itemId =
    input.itemId ??
    `stk_${input.sku
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')}`;
  const itemRef = propRef.collection('stockItems').doc(itemId);

  return db.runTransaction(async (tx) => {
    const snaps = await txGetAllSorted(tx, [propRef, itemRef]);
    if (!snaps.get(propRef.path)?.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const created = !snaps.get(itemRef.path)?.exists;

    const item: StockItemDoc = {
      id: itemId,
      propertyId: input.propertyId,
      sku: input.sku.trim().toUpperCase(),
      name: input.name,
      category: input.category,
      unit: input.unit,
      currentQty: input.currentQty,
      parLevel: input.parLevel,
      unitCostCentavos: assertCentavos(input.unitCostCentavos),
      ...(input.retailPriceCentavos !== undefined
        ? { retailPriceCentavos: assertCentavos(input.retailPriceCentavos) }
        : {}),
      updatedByUid: staff.uid,
      updatedAt: null,
    };

    tx.set(
      itemRef,
      {
        ...item,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: created ? 'stockroom.item_created' : 'stockroom.item_updated',
      targetPath: itemRef.path,
      metadata: {
        sku: item.sku,
        category: item.category,
        currentQty: item.currentQty,
        parLevel: item.parLevel,
      },
    });

    return { item: { ...item, updatedAt: null }, created };
  });
});

export const recordStockMovement = onCall(
  async (request): Promise<RecordStockMovementResponse> => {
    const input = parseSchema(RecordStockMovementSchema, request.data);
    const staff = requireStaff(
      request,
      ['front_desk', 'admin', 'owner', 'housekeeping', 'fnb'],
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(input.propertyId);
    const itemRef = propRef.collection('stockItems').doc(input.stockItemId);
    const moveRef = propRef.collection('stockMovements').doc();
    const idemKey = `stk_mov_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'recordStockMovement',
      propertyId: input.propertyId,
      stockItemId: input.stockItemId,
      kind: input.kind,
      quantityDelta: input.quantityDelta,
      wasteGrams: input.wasteGrams ?? 0,
    });

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [idemRef, itemRef]);
      const cached = checkIdempotencySnap<RecordStockMovementResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      const itemSnap = snaps.get(itemRef.path)!;
      if (!itemSnap.exists) {
        throw new HttpsError('not-found', `Stock item '${input.stockItemId}' not found`);
      }
      const item = itemSnap.data() as StockItemDoc;

      const normalizedDelta =
        input.kind === 'restock'
          ? Math.abs(input.quantityDelta)
          : input.kind === 'consume' || input.kind === 'waste'
            ? -Math.abs(input.quantityDelta)
            : input.quantityDelta;

      const resultingQty = item.currentQty + normalizedDelta;
      if (resultingQty < 0) {
        throw new HttpsError(
          'failed-precondition',
          `Insufficient stock for '${item.name}': have ${item.currentQty}, delta ${normalizedDelta}`,
        );
      }

      const movement: StockMovementDoc = {
        id: moveRef.id,
        propertyId: input.propertyId,
        stockItemId: item.id,
        itemName: item.name,
        kind: input.kind,
        quantityDelta: normalizedDelta,
        resultingQty,
        ...(input.wasteGrams !== undefined ? { wasteGrams: input.wasteGrams } : {}),
        bookingId: null,
        reason: input.reason,
        actorUid: staff.uid,
        createdAt: null,
      };

      tx.update(itemRef, {
        currentQty: resultingQty,
        updatedByUid: staff.uid,
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(moveRef, {
        ...movement,
        createdAt: FieldValue.serverTimestamp(),
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'stockroom.movement_recorded',
        targetPath: itemRef.path,
        metadata: {
          kind: input.kind,
          quantityDelta: normalizedDelta,
          resultingQty,
          wasteGrams: input.wasteGrams ?? null,
        },
      });

      const response: RecordStockMovementResponse = {
        item: { ...item, currentQty: resultingQty, updatedByUid: staff.uid, updatedAt: null },
        movement: { ...movement, createdAt: null },
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'recordStockMovement',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

export const logMinibarConsumption = onCall(
  async (request): Promise<LogMinibarConsumptionResponse> => {
    const input = parseSchema(LogMinibarConsumptionSchema, request.data);
    const staff = requireStaff(
      request,
      ['housekeeping', 'front_desk', 'admin', 'owner'],
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(input.propertyId);
    const bookingRef = propRef.collection('bookings').doc(input.bookingId);
    const idemKey = `minibar_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);

    const uniqueItemIds = [...new Set(input.items.map((i) => i.stockItemId))].sort();
    const itemRefs = uniqueItemIds.map((id) => propRef.collection('stockItems').doc(id));

    const requestHash = computeRequestHash({
      operation: 'logMinibarConsumption',
      propertyId: input.propertyId,
      bookingId: input.bookingId,
      items: input.items,
    });

    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

    return db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [
        idemRef,
        propRef,
        bookingRef,
        auditDayRef(propRef, preBusinessDate),
        ...itemRefs,
      ];
      const snaps = await txGetAllSorted(tx, refs);
      const cached = checkIdempotencySnap<LogMinibarConsumptionResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      const property = snaps.get(propRef.path)!.data() as PropertyDoc;
      await assertBusinessDayNotLocked(tx, propRef, property.businessDate, snaps);

      const bSnap = snaps.get(bookingRef.path)!;
      if (!bSnap.exists) {
        throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
      }
      const booking = bSnap.data() as BookingDoc;
      if (booking.status !== 'checked_in' && booking.status !== 'confirmed') {
        throw new HttpsError(
          'failed-precondition',
          `Cannot post minibar charges to booking in status '${booking.status}'`,
        );
      }

      const qtyByItem = new Map<string, number>();
      for (const line of input.items) {
        qtyByItem.set(line.stockItemId, (qtyByItem.get(line.stockItemId) ?? 0) + line.quantity);
      }

      const nowMs = Date.now();
      const newExtras: FolioExtraItem[] = [];
      let totalChargedCentavos = 0;
      let itemsDeducted = 0;

      for (const itemRef of itemRefs) {
        const snap = snaps.get(itemRef.path)!;
        if (!snap.exists) {
          throw new HttpsError('not-found', `Stock item '${itemRef.id}' not found`);
        }
        const stock = snap.data() as StockItemDoc;
        const qty = qtyByItem.get(stock.id) ?? 0;
        if (qty <= 0) continue;

        const resultingQty = stock.currentQty - qty;
        if (resultingQty < 0) {
          throw new HttpsError(
            'failed-precondition',
            `Insufficient minibar stock for '${stock.name}' (available ${stock.currentQty}, requested ${qty})`,
          );
        }

        const unitPriceCentavos = assertCentavos(stock.retailPriceCentavos ?? stock.unitCostCentavos);
        const lineTotalCentavos = assertCentavos(unitPriceCentavos * qty);
        totalChargedCentavos = assertCentavos(totalChargedCentavos + lineTotalCentavos);
        itemsDeducted += qty;

        tx.update(itemRef, {
          currentQty: resultingQty,
          updatedByUid: staff.uid,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const moveRef = propRef.collection('stockMovements').doc();
        tx.set(moveRef, {
          id: moveRef.id,
          propertyId: input.propertyId,
          stockItemId: stock.id,
          itemName: stock.name,
          kind: 'consume',
          quantityDelta: -qty,
          resultingQty,
          bookingId: booking.id,
          reason: `Minibar checkout consumption (${booking.confirmationCode})`,
          actorUid: staff.uid,
          createdAt: FieldValue.serverTimestamp(),
        });

        newExtras.push({
          id: `mb_${moveRef.id}`,
          category: 'minibar',
          label: `Minibar: ${stock.name}`,
          unitPriceCentavos,
          quantity: qty,
          totalCentavos: lineTotalCentavos,
          businessDate: property.businessDate,
          notes: input.notes ?? '',
          status: 'active',
          addedByUid: staff.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        });
      }

      const nextExtras = [...(booking.folioExtras ?? []), ...newExtras];
      const nextExtrasTotal = assertCentavos(
        (booking.extrasTotalCentavos ?? 0) + totalChargedCentavos,
      );
      const nextTotal = assertCentavos(booking.totalCentavos + totalChargedCentavos);
      const paySummary = computeBookingPaymentSummary({
        totalCentavos: nextTotal,
        paidCentavos: booking.paidCentavos,
        refundedCentavos: booking.refundedCentavos ?? 0,
      });

      tx.update(bookingRef, {
        folioExtras: nextExtras,
        extrasTotalCentavos: nextExtrasTotal,
        totalCentavos: nextTotal,
        balanceCentavos: paySummary.balanceCentavos,
        overpaidCentavos: paySummary.overpaidCentavos,
        paymentStatus: paySummary.paymentStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeTransactionEntry(tx, input.propertyId, {
        bookingId: booking.id,
        paymentSessionId: null,
        type: 'minibar_charge',
        direction: 'debit',
        amountCentavos: totalChargedCentavos,
        providerRef: idemKey,
        reason: `Minibar consumption (${itemsDeducted} item(s))`,
        actorUid: staff.uid,
        businessDate: property.businessDate,
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'housekeeping.minibar_logged',
        targetPath: bookingRef.path,
        metadata: {
          bookingId: booking.id,
          itemsDeducted,
          totalChargedCentavos,
        },
      });

      const response: LogMinibarConsumptionResponse = {
        bookingId: booking.id,
        totalChargedCentavos,
        newBalanceCentavos: paySummary.balanceCentavos,
        itemsDeducted,
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'logMinibarConsumption',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);
