import type { Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  assertCentavos,
  CURRENCY,
  RefundBookingPaymentSchema,
  type BookingDoc,
  type BookingStatus,
  type PaymentSessionDoc,
  type PaymentStatus,
  type PropertyDoc,
  type RefundBookingPaymentResponse,
  type TransactionDirection,
  type TransactionDoc,
  type TransactionType,
} from '@hms/domain';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import { logStructured } from '../observability/logger';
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
import type { RefundOutput } from './gateway';
import { defaultPaymentGateway } from './paymongoClient';

const REFUNDABLE_BOOKING_STATUSES: readonly BookingStatus[] = [
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
  'pending_payment',
];

export interface BookingPaymentSummary {
  paidCentavos: number;
  refundedCentavos: number;
  netPaidCentavos: number;
  balanceCentavos: number;
  overpaidCentavos: number;
  paymentStatus: PaymentStatus;
}

/**
 * Pure integer-centavo reconciliation across total charges, captured PayMongo
 * payments, and refunds. Binary floats are forbidden.
 */
export function computeBookingPaymentSummary(params: {
  totalCentavos: number;
  paidCentavos: number;
  refundedCentavos?: number;
}): BookingPaymentSummary {
  const totalCentavos = assertCentavos(params.totalCentavos);
  const paidCentavos = assertCentavos(params.paidCentavos);
  const refundedCentavos = assertCentavos(params.refundedCentavos ?? 0);
  const netPaidCentavos = Math.max(0, paidCentavos - refundedCentavos);
  const balanceCentavos = Math.max(0, totalCentavos - netPaidCentavos);
  const overpaidCentavos = Math.max(0, netPaidCentavos - totalCentavos);

  let paymentStatus: PaymentStatus;
  if (paidCentavos > 0 && netPaidCentavos === 0) {
    paymentStatus = 'refunded';
  } else if (netPaidCentavos > 0 && netPaidCentavos >= totalCentavos) {
    paymentStatus = 'paid';
  } else if (netPaidCentavos > 0) {
    paymentStatus = 'partially_paid';
  } else {
    paymentStatus = 'unpaid';
  }

  return {
    paidCentavos,
    refundedCentavos,
    netPaidCentavos,
    balanceCentavos,
    overpaidCentavos,
    paymentStatus,
  };
}

export interface WriteTransactionEntryInput {
  id?: string;
  bookingId: string;
  paymentSessionId: string | null;
  type: TransactionType;
  direction: TransactionDirection;
  amountCentavos: number;
  providerRef: string | null;
  reason: string;
  actorUid: string;
  businessDate?: string;
}

/**
 * Appends an immutable PHP centavo transaction ledger entry inside a Firestore transaction.
 */
export function writeTransactionEntry(
  tx: Transaction,
  propertyId: string,
  entry: WriteTransactionEntryInput,
): string {
  const amountCentavos = assertCentavos(entry.amountCentavos);
  const transactionsCol = db
    .collection('properties')
    .doc(propertyId)
    .collection('transactions');
  const txRef = entry.id ? transactionsCol.doc(entry.id) : transactionsCol.doc();

  const doc: Omit<TransactionDoc, 'createdAt'> & { createdAt: unknown } = {
    id: txRef.id,
    propertyId,
    bookingId: entry.bookingId,
    paymentSessionId: entry.paymentSessionId,
    type: entry.type,
    direction: entry.direction,
    amountCentavos,
    currency: CURRENCY,
    providerRef: entry.providerRef,
    reason: entry.reason,
    actorUid: entry.actorUid,
    ...(entry.businessDate ? { businessDate: entry.businessDate } : {}),
    createdAt: FieldValue.serverTimestamp(),
  };

  tx.set(txRef, doc);
  return txRef.id;
}

/**
 * Processes a PayMongo refund using a 2-phase saga and idempotency lock,
 * then writes the credit ledger entry, audit log, and outbox notification.
 */
export const refundBookingPayment = onCall(
  async (request): Promise<RefundBookingPaymentResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(RefundBookingPaymentSchema, request.data);
    const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const bookingRef = propRef.collection('bookings').doc(input.bookingId);
    const sessionRef = propRef.collection('paymentSessions').doc(input.paymentSessionId);
    const idemKey = `refund_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);

    const requestHash = computeRequestHash({
      operation: 'refundBookingPayment',
      propertyId: input.propertyId,
      bookingId: input.bookingId,
      paymentSessionId: input.paymentSessionId,
      amountCentavos: input.amountCentavos,
      reason: input.reason,
    });

    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

    const phase1 = await db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [
        idemRef,
        propRef,
        bookingRef,
        sessionRef,
        auditDayRef(propRef, preBusinessDate),
      ]);
      const cached = checkIdempotencySnap<RefundBookingPaymentResponse>(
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
      const property = propSnap.data() as PropertyDoc;
      if (property.businessDate !== preBusinessDate) {
        throw new HttpsError(
          'aborted',
          'Property business date changed concurrently; please retry refundBookingPayment',
        );
      }
      await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);

      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
      }
      const booking = bookingSnap.data() as BookingDoc;

      if (!REFUNDABLE_BOOKING_STATUSES.includes(booking.status)) {
        throw new HttpsError(
          'failed-precondition',
          `Cannot refund booking with status '${booking.status}'`,
        );
      }

      const sessionSnap = snaps.get(sessionRef.path)!;
      if (!sessionSnap.exists) {
        throw new HttpsError(
          'not-found',
          `Payment session '${input.paymentSessionId}' not found`,
        );
      }
      const session = sessionSnap.data() as PaymentSessionDoc;

      if (
        session.targetType !== 'booking' ||
        session.targetId !== input.bookingId ||
        session.status !== 'paid'
      ) {
        throw new HttpsError(
          'failed-precondition',
          'Payment session must be a paid session for this booking',
        );
      }

      const refundAmount = assertCentavos(input.amountCentavos);
      if (refundAmount <= 0) {
        throw new HttpsError('invalid-argument', 'Refund amount must be greater than zero');
      }

      const paidCentavos = assertCentavos(booking.paidCentavos);
      const alreadyRefunded = assertCentavos(booking.refundedCentavos ?? 0);
      const netPaidCentavos = paidCentavos - alreadyRefunded;
      if (refundAmount > netPaidCentavos) {
        throw new HttpsError(
          'failed-precondition',
          `Refund amount (${refundAmount}) exceeds net paid amount (${netPaidCentavos})`,
        );
      }

      const sessionPaid = assertCentavos(session.amountCentavos);
      const sessionRefunded = assertCentavos(session.refundedCentavos ?? 0);
      const sessionRemaining = sessionPaid - sessionRefunded;
      if (refundAmount > sessionRemaining) {
        throw new HttpsError(
          'failed-precondition',
          `Refund amount (${refundAmount}) exceeds remaining refundable amount on payment session (${sessionRemaining})`,
        );
      }

      const refundId = propRef.collection('transactions').doc().id;
      writeIdempotencyInProgress(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'refundBookingPayment',
        requestHash,
      });

      return {
        kind: 'reserved' as const,
        refundId,
        paymongoSessionId: session.paymongoSessionId,
        paymongoPaymentId: session.paymongoPaymentId ?? null,
      };
    });

    if (phase1.kind === 'cached') {
      logStructured('info', 'refundBookingPayment idempotent replay', {
        propertyId: input.propertyId,
        operation: 'refundBookingPayment',
        actorUid: staff.uid,
        actorRole: staff.role,
        bookingId: input.bookingId,
        sessionId: input.paymentSessionId,
        refundId: phase1.response.refundId,
        amountCentavos: phase1.response.amountCentavos,
        outcome: 'replayed',
        durationMs: Date.now() - startedAt,
      });
      return phase1.response;
    }

    let refundOut: RefundOutput;
    try {
      refundOut = await defaultPaymentGateway.createRefund({
        propertyId: input.propertyId,
        refundId: phase1.refundId,
        paymentSessionId: input.paymentSessionId,
        paymongoSessionId: phase1.paymongoSessionId,
        paymongoPaymentId: phase1.paymongoPaymentId,
        amountCentavos: input.amountCentavos,
        currency: CURRENCY,
        reason: input.reason,
      });
    } catch {
      await idemRef.delete();
      logStructured('error', 'refundBookingPayment gateway failed', {
        propertyId: input.propertyId,
        operation: 'refundBookingPayment',
        actorUid: staff.uid,
        actorRole: staff.role,
        bookingId: input.bookingId,
        sessionId: input.paymentSessionId,
        refundId: phase1.refundId,
        amountCentavos: input.amountCentavos,
        outcome: 'error',
        errorCode: 'unavailable',
        durationMs: Date.now() - startedAt,
      });
      throw new HttpsError('unavailable', 'Payment gateway unavailable; please retry');
    }

    const response = await db.runTransaction(
      async (tx): Promise<RefundBookingPaymentResponse> => {
        const snaps = await txGetAllSorted(tx, [propRef, bookingRef, sessionRef]);
        const propSnap = snaps.get(propRef.path)!;
        const bookingSnap = snaps.get(bookingRef.path)!;
        const sessionSnap = snaps.get(sessionRef.path)!;

        if (!propSnap.exists) {
          throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
        }
        if (!bookingSnap.exists) {
          throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
        }
        if (!sessionSnap.exists) {
          throw new HttpsError(
            'not-found',
            `Payment session '${input.paymentSessionId}' not found`,
          );
        }

        const property = propSnap.data() as PropertyDoc;
        const booking = bookingSnap.data() as BookingDoc;
        const session = sessionSnap.data() as PaymentSessionDoc;
        const paidCentavos = assertCentavos(booking.paidCentavos);
        const alreadyRefunded = assertCentavos(booking.refundedCentavos ?? 0);
        const nextRefunded = assertCentavos(alreadyRefunded + input.amountCentavos);
        if (nextRefunded > paidCentavos) {
          throw new HttpsError(
            'failed-precondition',
            'Refund amount exceeds net paid amount',
          );
        }

        const sessionPaid = assertCentavos(session.amountCentavos);
        const sessionRefunded = assertCentavos(session.refundedCentavos ?? 0);
        const nextSessionRefunded = assertCentavos(sessionRefunded + input.amountCentavos);
        if (nextSessionRefunded > sessionPaid) {
          throw new HttpsError(
            'failed-precondition',
            'Refund amount exceeds remaining payment session capture',
          );
        }

        const summary = computeBookingPaymentSummary({
          totalCentavos: booking.totalCentavos,
          paidCentavos,
          refundedCentavos: nextRefunded,
        });
        const nextPaymentStatus: PaymentStatus = summary.paymentStatus;

        writeTransactionEntry(tx, input.propertyId, {
          id: phase1.refundId,
          bookingId: input.bookingId,
          paymentSessionId: input.paymentSessionId,
          type: 'paymongo_refund',
          direction: 'debit',
          amountCentavos: input.amountCentavos,
          providerRef: refundOut.providerRefundId,
          reason: input.reason,
          actorUid: staff.uid,
          businessDate: property.businessDate,
        });

        tx.update(sessionRef, {
          refundedCentavos: nextSessionRefunded,
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.update(bookingRef, {
          refundedCentavos: nextRefunded,
          balanceCentavos: summary.balanceCentavos,
          overpaidCentavos: summary.overpaidCentavos,
          paymentStatus: nextPaymentStatus,
          updatedAt: FieldValue.serverTimestamp(),
        });

        writeAuditLog(tx, input.propertyId, {
          actorUid: staff.uid,
          actorRole: staff.role,
          action: 'booking.payment_refunded',
          targetPath: bookingRef.path,
          metadata: {
            bookingId: input.bookingId,
            paymentSessionId: input.paymentSessionId,
            refundId: phase1.refundId,
            providerRefundId: refundOut.providerRefundId,
            amountCentavos: input.amountCentavos,
            refundedCentavos: nextRefunded,
            paymentStatus: nextPaymentStatus,
          },
        });

        enqueueNotificationOutbox(tx, input.propertyId, {
          eventType: 'payment_refunded',
          recipientType: 'guest',
          bookingId: input.bookingId,
          sessionId: input.paymentSessionId,
          confirmationCode: booking.confirmationCode,
          deliveryPayload: {
            refundId: phase1.refundId,
            amountCentavos: input.amountCentavos,
            refundedCentavos: nextRefunded,
            paymentStatus: nextPaymentStatus,
          },
        });

        const result: RefundBookingPaymentResponse = {
          refundId: phase1.refundId,
          transactionId: phase1.refundId,
          bookingId: input.bookingId,
          amountCentavos: input.amountCentavos,
          refundedCentavos: nextRefunded,
          paymentStatus: nextPaymentStatus,
        };

        writeIdempotencyCompleted(tx, idemRef, {
          key: idemKey,
          uid: staff.uid,
          operation: 'refundBookingPayment',
          requestHash,
          result,
        });

        return result;
      },
    );

    logStructured('info', 'refundBookingPayment completed', {
      propertyId: input.propertyId,
      operation: 'refundBookingPayment',
      actorUid: staff.uid,
      actorRole: staff.role,
      bookingId: input.bookingId,
      sessionId: input.paymentSessionId,
      refundId: response.refundId,
      amountCentavos: response.amountCentavos,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return response;
  },
);
