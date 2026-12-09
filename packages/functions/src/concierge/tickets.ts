import crypto from 'node:crypto';
import {
  AdvanceConciergeTicketSchema,
  assertCentavos,
  CreateConciergeTicketSchema,
  CreatePublicConciergeRequestSchema,
  DEFAULT_PROPERTY_ID,
  transitionConciergeTicket,
  type AdvanceConciergeTicketResponse,
  type BookingDoc,
  type ConciergeTicketDoc,
  type ConciergeTicketKind,
  type CreateConciergeTicketResponse,
  type CreatePublicConciergeRequestResponse,
  type FolioExtraCategory,
  type FolioExtraItem,
  type PropertyDoc,
  type PublicConciergeTicketSummary,
  type RoomDoc,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import { computeBookingPaymentSummary, writeTransactionEntry } from '../payments/ledger';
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
} from '../transactions/slotLock';

function makeTicketNumber(): string {
  return `CN-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function mapKindToFolioCategory(kind: ConciergeTicketKind): FolioExtraCategory {
  if (kind === 'airport_transfer') return 'airport_transfer';
  if (kind === 'laundry') return 'laundry';
  return 'other';
}

export function toPublicConciergeSummary(doc: ConciergeTicketDoc): PublicConciergeTicketSummary {
  return {
    id: doc.id,
    ticketNumber: doc.ticketNumber,
    kind: doc.kind,
    status: doc.status,
    title: doc.title,
    details: doc.details,
    flightNumber: doc.flightNumber ?? null,
    scheduledTimeIso: doc.scheduledTimeIso ?? null,
    chargeCentavos: doc.chargeCentavos,
    createdAtMs: timestampLikeToMs(doc.createdAt),
  };
}

export const createConciergeTicket = onCall(
  async (request): Promise<CreateConciergeTicketResponse> => {
    const input = parseSchema(CreateConciergeTicketSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const ticketRef = propRef.collection('conciergeTickets').doc();
    const bookingRef = input.bookingId
      ? propRef.collection('bookings').doc(input.bookingId)
      : null;
    const idemKey = `conc_create_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'createConciergeTicket',
      propertyId: input.propertyId,
      kind: input.kind,
      bookingId: input.bookingId ?? null,
      title: input.title,
      chargeCentavos: input.chargeCentavos ?? 0,
    });

    let preRoomRef: DocumentReference | null = null;
    if (bookingRef) {
      const preBookingSnap = await bookingRef.get();
      if (preBookingSnap.exists) {
        const bk = preBookingSnap.data() as BookingDoc;
        if (bk.roomId) {
          preRoomRef = propRef.collection('rooms').doc(bk.roomId);
        }
      }
    }

    return db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [idemRef, propRef];
      if (bookingRef) refs.push(bookingRef);
      if (preRoomRef) refs.push(preRoomRef);
      const snaps = await txGetAllSorted(tx, refs);

      const cached = checkIdempotencySnap<CreateConciergeTicketResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      if (!snaps.get(propRef.path)?.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      let confirmationCode: string | null = null;
      let roomNumber: string | null = null;
      if (bookingRef) {
        const bSnap = snaps.get(bookingRef.path)!;
        if (!bSnap.exists) {
          throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
        }
        const bk = bSnap.data() as BookingDoc;
        confirmationCode = bk.confirmationCode;
        if (preRoomRef) {
          const rSnap = snaps.get(preRoomRef.path);
          if (rSnap?.exists) {
            roomNumber = (rSnap.data() as RoomDoc).roomNumber;
          }
        }
      }

      const ticket: ConciergeTicketDoc = {
        id: ticketRef.id,
        propertyId: input.propertyId,
        ticketNumber: makeTicketNumber(),
        kind: input.kind,
        status: input.assignedStaffUid ? 'assigned' : 'open',
        bookingId: input.bookingId ?? null,
        confirmationCode,
        roomNumber,
        guestName: input.guestName,
        title: input.title,
        details: input.details ?? '',
        flightNumber: input.flightNumber ?? null,
        luggageTagNumber: input.luggageTagNumber ?? null,
        scheduledTimeIso: input.scheduledTimeIso ?? null,
        assignedStaffUid: input.assignedStaffUid ?? null,
        chargeCentavos: assertCentavos(input.chargeCentavos ?? 0),
        chargedToFolio: false,
        slaMinutes: input.slaMinutes ?? 30,
        createdByUid: staff.uid,
        createdAt: null,
        updatedAt: null,
      };

      tx.set(ticketRef, {
        ...ticket,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'concierge.ticket_created',
        targetPath: ticketRef.path,
        metadata: {
          ticketNumber: ticket.ticketNumber,
          kind: ticket.kind,
          bookingId: ticket.bookingId,
        },
      });

      const response: CreateConciergeTicketResponse = {
        ticket: { ...ticket, createdAt: null, updatedAt: null },
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'createConciergeTicket',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

export const createPublicConciergeRequest = onCall(
  async (request): Promise<CreatePublicConciergeRequestResponse> => {
    const input = parseSchema(CreatePublicConciergeRequestSchema, request.data);
    const { booking, propertyId } = await findBookingByStayToken(
      input.stayToken,
      input.propertyId ?? DEFAULT_PROPERTY_ID,
    );

    if (booking.status !== 'confirmed' && booking.status !== 'checked_in') {
      throw new HttpsError(
        'failed-precondition',
        `Concierge requests require an active stay (current status: '${booking.status}')`,
      );
    }

    const propRef = db.collection('properties').doc(propertyId);
    const ticketRef = propRef.collection('conciergeTickets').doc();
    const roomRef = booking.roomId ? propRef.collection('rooms').doc(booking.roomId) : null;
    const idemKey = `pub_conc_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'createPublicConciergeRequest',
      bookingId: booking.id,
      kind: input.kind,
      title: input.title,
    });

    return db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [idemRef];
      if (roomRef) refs.push(roomRef);
      const snaps = await txGetAllSorted(tx, refs);

      const cached = checkIdempotencySnap<CreatePublicConciergeRequestResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      let roomNumber: string | null = null;
      if (roomRef) {
        const rSnap = snaps.get(roomRef.path);
        if (rSnap?.exists) {
          roomNumber = (rSnap.data() as RoomDoc).roomNumber;
        }
      }

      const ticket: ConciergeTicketDoc = {
        id: ticketRef.id,
        propertyId,
        ticketNumber: makeTicketNumber(),
        kind: input.kind,
        status: 'open',
        bookingId: booking.id,
        confirmationCode: booking.confirmationCode,
        roomNumber,
        guestName: booking.guest.fullName,
        title: input.title,
        details: input.details ?? '',
        flightNumber: input.flightNumber ?? null,
        luggageTagNumber: null,
        scheduledTimeIso: input.scheduledTimeIso ?? null,
        assignedStaffUid: null,
        chargeCentavos: 0,
        chargedToFolio: false,
        slaMinutes: 20,
        createdByUid: 'guest_portal',
        createdAt: null,
        updatedAt: null,
      };

      tx.set(ticketRef, {
        ...ticket,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, propertyId, {
        actorUid: 'guest_portal',
        actorRole: 'system',
        action: 'concierge.public_request_created',
        targetPath: ticketRef.path,
        metadata: {
          ticketNumber: ticket.ticketNumber,
          kind: ticket.kind,
          bookingId: booking.id,
        },
      });

      const response: CreatePublicConciergeRequestResponse = {
        ticket: toPublicConciergeSummary({ ...ticket, createdAt: Date.now() }),
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: 'guest_portal',
        operation: 'createPublicConciergeRequest',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

export const advanceConciergeTicket = onCall(
  async (request): Promise<AdvanceConciergeTicketResponse> => {
    const input = parseSchema(AdvanceConciergeTicketSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const ticketRef = propRef.collection('conciergeTickets').doc(input.ticketId);
    const idemKey = input.idempotencyKey ? `conc_adv_${input.idempotencyKey}` : null;
    const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
    const requestHash = computeRequestHash({
      operation: 'advanceConciergeTicket',
      propertyId: input.propertyId,
      ticketId: input.ticketId,
      status: input.status,
      chargeToRoomOnComplete: input.chargeToRoomOnComplete ?? false,
    });

    const [prePropSnap, preTicketSnap] = await Promise.all([propRef.get(), ticketRef.get()]);
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    if (!preTicketSnap.exists) {
      throw new HttpsError('not-found', `Concierge ticket '${input.ticketId}' not found`);
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
    const preTicket = preTicketSnap.data() as ConciergeTicketDoc;
    const bookingRef = preTicket.bookingId
      ? propRef.collection('bookings').doc(preTicket.bookingId)
      : null;

    return db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [
        propRef,
        ticketRef,
        auditDayRef(propRef, preBusinessDate),
      ];
      if (bookingRef) refs.push(bookingRef);
      if (idemRef) refs.push(idemRef);

      const snaps = await txGetAllSorted(tx, refs);
      if (idemRef) {
        const cached = checkIdempotencySnap<AdvanceConciergeTicketResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) return cached;
      }

      const property = snaps.get(propRef.path)!.data() as PropertyDoc;
      const ticketSnap = snaps.get(ticketRef.path)!;
      if (!ticketSnap.exists) {
        throw new HttpsError('not-found', `Concierge ticket '${input.ticketId}' not found`);
      }
      const ticket = ticketSnap.data() as ConciergeTicketDoc;

      let nextStatus = ticket.status;
      if (input.status !== ticket.status) {
        try {
          nextStatus = transitionConciergeTicket(ticket.status, input.status);
        } catch (err) {
          throw new HttpsError(
            'failed-precondition',
            err instanceof Error ? err.message : 'Invalid concierge status transition',
          );
        }
      }

      let chargedToFolio = ticket.chargedToFolio;
      if (
        nextStatus === 'completed' &&
        input.chargeToRoomOnComplete &&
        ticket.chargeCentavos > 0 &&
        !ticket.chargedToFolio &&
        bookingRef
      ) {
        await assertBusinessDayNotLocked(tx, propRef, property.businessDate, snaps);
        const bSnap = snaps.get(bookingRef.path)!;
        if (!bSnap.exists) {
          throw new HttpsError('not-found', 'Linked booking not found for folio charge');
        }
        const booking = bSnap.data() as BookingDoc;
        if (booking.status === 'cancelled' || booking.status === 'no_show') {
          throw new HttpsError(
            'failed-precondition',
            'Cannot charge concierge service to a cancelled/no-show booking',
          );
        }

        const nowMs = Date.now();
        const extraItem: FolioExtraItem = {
          id: `conc_${ticket.id}`,
          category: mapKindToFolioCategory(ticket.kind),
          label: `Concierge: ${ticket.title} (${ticket.ticketNumber})`,
          unitPriceCentavos: ticket.chargeCentavos,
          quantity: 1,
          totalCentavos: ticket.chargeCentavos,
          businessDate: property.businessDate,
          notes: input.notes ?? ticket.details,
          status: 'active',
          addedByUid: staff.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        const nextExtras = [...(booking.folioExtras ?? []), extraItem];
        const nextExtrasTotal = assertCentavos(
          (booking.extrasTotalCentavos ?? 0) + ticket.chargeCentavos,
        );
        const nextTotal = assertCentavos(booking.totalCentavos + ticket.chargeCentavos);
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
          type: 'concierge_charge',
          direction: 'debit',
          amountCentavos: ticket.chargeCentavos,
          providerRef: ticket.ticketNumber,
          reason: `Concierge service ${ticket.ticketNumber}: ${ticket.title}`,
          actorUid: staff.uid,
          businessDate: property.businessDate,
        });

        chargedToFolio = true;
      }

      const updated: ConciergeTicketDoc = {
        ...ticket,
        status: nextStatus,
        assignedStaffUid:
          input.assignedStaffUid !== undefined ? input.assignedStaffUid : ticket.assignedStaffUid,
        details: input.notes ? `${ticket.details}\n${input.notes}`.trim() : ticket.details,
        chargedToFolio,
        updatedAt: null,
      };

      tx.update(ticketRef, {
        status: updated.status,
        assignedStaffUid: updated.assignedStaffUid ?? null,
        details: updated.details,
        chargedToFolio,
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (ticket.bookingId) {
        enqueueNotificationOutbox(tx, input.propertyId, {
          eventType: 'concierge_ticket_updated',
          recipientType: 'guest',
          bookingId: ticket.bookingId,
          confirmationCode: ticket.confirmationCode,
          deliveryPayload: {
            ticketNumber: ticket.ticketNumber,
            status: nextStatus,
            title: ticket.title,
          },
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'concierge.ticket_advanced',
        targetPath: ticketRef.path,
        metadata: {
          ticketNumber: ticket.ticketNumber,
          fromStatus: ticket.status,
          toStatus: nextStatus,
          chargedToFolio,
        },
      });

      const response: AdvanceConciergeTicketResponse = {
        ticket: { ...updated, createdAt: null, updatedAt: null },
        chargedToFolio,
      };
      if (idemRef && idemKey) {
        writeIdempotencyCompleted(tx, idemRef, {
          key: idemKey,
          uid: staff.uid,
          operation: 'advanceConciergeTicket',
          requestHash,
          result: response,
        });
      }
      return response;
    });
  },
);
