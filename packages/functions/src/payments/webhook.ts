import crypto from 'node:crypto';
import {
  assertCentavos,
  CURRENCY,
  generateConfirmationCode,
  GetDevPaymentSessionSchema,
  nightsOf,
  SimulateWebhookInputSchema,
  transitionBooking,
  type BookingDoc,
  type BookingSource,
  type GetDevPaymentSessionResponse,
  type HoldDoc,
  type PaymentSessionDoc,
  type PaymentStatus,
  type SimulateWebhookResponse,
} from '@hms/domain';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import type { DocumentReference } from 'firebase-admin/firestore';
import { isDevSimulatorAllowed, isEmulatorOnly } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import {
  generateStayToken,
  hashStayToken,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
} from '../transactions/slotLock';
import type { ParsedWebhookEvent } from './gateway';
import { defaultPaymentGateway } from './paymongoClient';

function extractSurnameLower(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return (parts[parts.length - 1] ?? fullName).toLowerCase();
}

function holdChannelToBookingSource(channel: HoldDoc['channel']): BookingSource {
  if (channel === 'messenger') return 'messenger_hold';
  if (channel === 'viber') return 'viber_hold';
  return 'front_desk';
}

async function resolveSessionDocRef(params: {
  propertyId?: string;
  sessionId?: string;
  providerSessionId?: string | null;
}): Promise<DocumentReference | null> {
  if (params.propertyId && params.sessionId) {
    return db
      .collection('properties')
      .doc(params.propertyId)
      .collection('paymentSessions')
      .doc(params.sessionId);
  }

  if (params.providerSessionId) {
    const cg = await db
      .collectionGroup('paymentSessions')
      .where('paymongoSessionId', '==', params.providerSessionId)
      .limit(1)
      .get();
    if (!cg.empty) {
      return cg.docs[0]!.ref;
    }
  }

  if (params.sessionId) {
    const cgById = await db
      .collectionGroup('paymentSessions')
      .where('id', '==', params.sessionId)
      .limit(1)
      .get();
    if (!cgById.empty) {
      return cgById.docs[0]!.ref;
    }
  }

  return null;
}

export interface ProcessWebhookOutcome {
  eventId: string;
  sessionId: string;
  propertyId: string;
  status: PaymentSessionDoc['status'];
  targetType: 'booking' | 'hold';
  targetId: string;
  alreadyProcessed: boolean;
}

export async function processPaymongoWebhookEvent(
  event: ParsedWebhookEvent,
): Promise<ProcessWebhookOutcome> {
  if (!event.eventId) {
    throw new HttpsError('invalid-argument', 'Webhook eventId is missing');
  }

  const sessionRef = await resolveSessionDocRef({
    propertyId: event.metadata.propertyId,
    sessionId: event.metadata.sessionId,
    providerSessionId: event.providerSessionId,
  });

  if (!sessionRef) {
    throw new HttpsError('not-found', 'Matching payment session not found');
  }

  const preSessionSnap = await sessionRef.get();
  if (!preSessionSnap.exists) {
    throw new HttpsError('not-found', 'Payment session does not exist');
  }
  const preSession = preSessionSnap.data() as PaymentSessionDoc;
  const propertyId = preSession.propertyId;
  const propRef = db.collection('properties').doc(propertyId);
  const targetRef =
    preSession.targetType === 'hold'
      ? propRef.collection('holds').doc(preSession.targetId)
      : propRef.collection('bookings').doc(preSession.targetId);

  let holdNights: string[] = [];
  let holdPreData: HoldDoc | null = null;
  if (preSession.targetType === 'hold') {
    const preHoldSnap = await targetRef.get();
    if (preHoldSnap.exists) {
      holdPreData = preHoldSnap.data() as HoldDoc;
      holdNights = nightsOf(holdPreData.checkIn, holdPreData.checkOut);
    }
  }

  const webhookEventRef = propRef.collection('webhookEvents').doc(event.eventId);
  const newBookingRef = propRef.collection('bookings').doc();

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [webhookEventRef, sessionRef, targetRef];
    if (holdPreData) {
      for (const dateKey of holdNights) {
        refsToRead.push(
          propRef.collection('availability').doc(`${holdPreData.categoryId}_${dateKey}`),
        );
        if (holdPreData.roomId) {
          refsToRead.push(
            propRef.collection('roomSchedules').doc(`${holdPreData.roomId}_${dateKey}`),
          );
        }
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    const webhookSnap = snaps.get(webhookEventRef.path)!;
    const sessionSnap = snaps.get(sessionRef.path)!;
    const targetSnap = snaps.get(targetRef.path)!;
    const session = sessionSnap.data() as PaymentSessionDoc;

    if (webhookSnap.exists) {
      return {
        eventId: event.eventId,
        sessionId: session.id,
        propertyId,
        status: session.status,
        targetType: session.targetType,
        targetId: session.targetId,
        alreadyProcessed: true,
      };
    }

    const isPaid =
      event.eventType === 'checkout_session.payment.paid' ||
      event.eventType === 'payment.paid';

    if (event.eventType === 'payment.failed') {
      tx.update(sessionRef, {
        status: 'failed',
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
        processedAt: FieldValue.serverTimestamp(),
        status: 'processed',
      });
      writeAuditLog(tx, propertyId, {
        actorUid: 'paymongo',
        actorRole: 'webhook',
        action: 'payment.failed',
        targetPath: sessionRef.path,
        metadata: {
          sessionId: session.id,
          targetType: session.targetType,
          targetId: session.targetId,
          amountCentavos: session.amountCentavos,
        },
      });
      return {
        eventId: event.eventId,
        sessionId: session.id,
        propertyId,
        status: 'failed',
        targetType: session.targetType,
        targetId: session.targetId,
        alreadyProcessed: false,
      };
    }

    if (!isPaid) {
      tx.set(webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
        processedAt: FieldValue.serverTimestamp(),
        status: 'ignored',
      });
      return {
        eventId: event.eventId,
        sessionId: session.id,
        propertyId,
        status: session.status,
        targetType: session.targetType,
        targetId: session.targetId,
        alreadyProcessed: false,
      };
    }

    if (session.targetType === 'hold') {
      if (!targetSnap.exists) {
        tx.update(sessionRef, {
          status: 'paid',
          paidAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(webhookEventRef, {
          eventId: event.eventId,
          type: event.eventType,
          sessionId: session.id,
          processedAt: FieldValue.serverTimestamp(),
          status: 'processed',
        });
        writeAuditLog(tx, propertyId, {
          actorUid: 'paymongo',
          actorRole: 'webhook',
          action: 'payment.late_after_hold_expiry',
          targetPath: targetRef.path,
          metadata: {
            requiresRefund: true,
            reason: 'hold_missing',
            holdId: session.targetId,
            sessionId: session.id,
            amountCentavos: session.amountCentavos,
          },
        });
      } else {
        const hold = targetSnap.data() as HoldDoc;
        if (hold.status === 'active') {
          for (const dateKey of holdNights) {
            const availRef = propRef
              .collection('availability')
              .doc(`${hold.categoryId}_${dateKey}`);
            const availSnap = snaps.get(availRef.path);
            if (availSnap?.exists) {
              const currentActiveHolds = Number(availSnap.data()?.activeHolds ?? 0);
              const currentSold = Number(availSnap.data()?.sold ?? 0);
              tx.update(availRef, {
                activeHolds: Math.max(0, currentActiveHolds - 1),
                sold: currentSold + 1,
              });
            }
            if (hold.roomId) {
              const schedRef = propRef
                .collection('roomSchedules')
                .doc(`${hold.roomId}_${dateKey}`);
              tx.set(schedRef, {
                roomId: hold.roomId,
                dateKey,
                categoryId: hold.categoryId,
                lockType: 'booking',
                bookingId: newBookingRef.id,
                holdId: null,
                status: 'confirmed',
              });
            }
          }

          const rawStayToken = generateStayToken();
          const confirmationCode = generateConfirmationCode(crypto.randomBytes(6));
          const paidCentavos = assertCentavos(session.amountCentavos);
          const totalCentavos = assertCentavos(hold.amountCentavos);
          const balanceCentavos = Math.max(0, totalCentavos - paidCentavos);
          const paymentStatus: PaymentStatus =
            paidCentavos >= totalCentavos ? 'paid' : paidCentavos > 0 ? 'partially_paid' : 'unpaid';

          const bookingDoc: Record<string, unknown> = {
            id: newBookingRef.id,
            confirmationCode,
            propertyId,
            categoryId: hold.categoryId,
            roomId: hold.roomId,
            checkIn: hold.checkIn,
            checkOut: hold.checkOut,
            nights: holdNights.length,
            adults: 2,
            children: 0,
            guest: {
              fullName: hold.guestName,
              surnameLower: extractSurnameLower(hold.guestName),
              email: hold.guestContact.includes('@') ? hold.guestContact : '',
              phone: hold.guestContact.includes('@') ? '' : hold.guestContact,
            },
            status: 'confirmed',
            paymentStatus,
            totalCentavos,
            paidCentavos,
            balanceCentavos,
            currency: CURRENCY,
            source: holdChannelToBookingSource(hold.channel),
            stayTokenHash: hashStayToken(rawStayToken),
            createdByUid: hold.createdByUid,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          };
          tx.set(newBookingRef, bookingDoc);

          tx.update(targetRef, {
            status: 'converted',
            bookingId: newBookingRef.id,
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.update(sessionRef, {
            status: 'paid',
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          tx.set(webhookEventRef, {
            eventId: event.eventId,
            type: event.eventType,
            sessionId: session.id,
            processedAt: FieldValue.serverTimestamp(),
            status: 'processed',
          });

          writeAuditLog(tx, propertyId, {
            actorUid: 'paymongo',
            actorRole: 'webhook',
            action: 'hold.converted_by_payment',
            targetPath: newBookingRef.path,
            metadata: {
              holdId: hold.id,
              bookingId: newBookingRef.id,
              sessionId: session.id,
              amountCentavos: paidCentavos,
            },
          });
        } else if (hold.status === 'expired' || hold.status === 'cancelled') {
          tx.update(sessionRef, {
            status: 'paid',
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.set(webhookEventRef, {
            eventId: event.eventId,
            type: event.eventType,
            sessionId: session.id,
            processedAt: FieldValue.serverTimestamp(),
            status: 'processed',
          });
          writeAuditLog(tx, propertyId, {
            actorUid: 'paymongo',
            actorRole: 'webhook',
            action: 'payment.late_after_hold_expiry',
            targetPath: targetRef.path,
            metadata: {
              requiresRefund: true,
              holdId: hold.id,
              holdStatus: hold.status,
              sessionId: session.id,
              amountCentavos: session.amountCentavos,
            },
          });
        } else {
          tx.update(sessionRef, {
            status: 'paid',
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.set(webhookEventRef, {
            eventId: event.eventId,
            type: event.eventType,
            sessionId: session.id,
            processedAt: FieldValue.serverTimestamp(),
            status: 'processed',
          });
          writeAuditLog(tx, propertyId, {
            actorUid: 'paymongo',
            actorRole: 'webhook',
            action: 'payment.duplicate_after_conversion',
            targetPath: targetRef.path,
            metadata: {
              holdId: hold.id,
              sessionId: session.id,
              amountCentavos: session.amountCentavos,
            },
          });
        }
      }
    } else {
      // targetType === 'booking'
      let auditAction = 'booking.payment_received';
      let extraAuditMeta: Record<string, string | number | boolean | null> = {};

      if (targetSnap.exists && session.status !== 'paid') {
        const booking = targetSnap.data() as BookingDoc;
        if (booking.status === 'cancelled' || booking.status === 'no_show') {
          auditAction = 'payment.late_after_booking_cancelled';
          extraAuditMeta = {
            bookingStatus: booking.status,
            requiresRefund: true,
          };
        } else {
          const nextPaid = assertCentavos(booking.paidCentavos + session.amountCentavos);
          const nextBalance = Math.max(0, booking.totalCentavos - nextPaid);
          const nextPaymentStatus: PaymentStatus =
            nextPaid >= booking.totalCentavos
              ? 'paid'
              : nextPaid > 0
                ? 'partially_paid'
                : 'unpaid';
          const nextStatus =
            booking.status === 'pending_payment'
              ? transitionBooking('pending_payment', 'confirm_payment')
              : booking.status;

          tx.update(targetRef, {
            paidCentavos: nextPaid,
            balanceCentavos: nextBalance,
            paymentStatus: nextPaymentStatus,
            status: nextStatus,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      tx.update(sessionRef, {
        status: 'paid',
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.set(webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
        processedAt: FieldValue.serverTimestamp(),
        status: 'processed',
      });

      writeAuditLog(tx, propertyId, {
        actorUid: 'paymongo',
        actorRole: 'webhook',
        action: auditAction,
        targetPath: targetRef.path,
        metadata: {
          bookingId: session.targetId,
          sessionId: session.id,
          amountCentavos: session.amountCentavos,
          ...extraAuditMeta,
        },
      });
    }

    return {
      eventId: event.eventId,
      sessionId: session.id,
      propertyId,
      status: 'paid',
      targetType: session.targetType,
      targetId: session.targetId,
      alreadyProcessed: false,
    };
  });
}

export const paymongoWebhook = onRequest(async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawBody =
    req.rawBody ??
    Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}), 'utf8');
  const signatureHeader =
    req.header('Paymongo-Signature') ?? req.header('paymongo-signature') ?? '';
  const secretKey = process.env.PAYMONGO_SECRET_KEY ?? '';
  const webhookSecret =
    process.env.PAYMONGO_WEBHOOK_SECRET ||
    (!secretKey && isEmulatorOnly() ? 'whsec_dev_emulator' : '');

  const isValid = defaultPaymentGateway.verifyWebhookSignature({
    signatureHeader,
    rawBody,
    webhookSecret,
    secretKey,
  });

  if (!isValid) {
    res.status(401).json({ error: 'Invalid or expired PayMongo webhook signature' });
    return;
  }

  try {
    const parsedEvent = defaultPaymentGateway.parseWebhookEvent(rawBody);
    const outcome = await processPaymongoWebhookEvent(parsedEvent);
    res.status(200).json({ ok: true, ...outcome });
  } catch (err) {
    if (err instanceof HttpsError && err.code === 'not-found') {
      res.status(200).json({ ok: true, ignored: true });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Webhook processing failed' });
  }
});

export const getDevPaymentSession = onCall(async (request): Promise<GetDevPaymentSessionResponse> => {
  if (!isDevSimulatorAllowed()) {
    throw new HttpsError(
      'failed-precondition',
      'Dev payment simulator is available only when PAYMONGO_SECRET_KEY is unset in emulator/dev mode',
    );
  }

  const input = parseSchema(GetDevPaymentSessionSchema, request.data);
  const sessionRef = await resolveSessionDocRef({
    propertyId: input.propertyId,
    sessionId: input.sessionId,
  });
  if (!sessionRef) {
    throw new HttpsError('not-found', 'Payment session not found');
  }

  const snap = await sessionRef.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Payment session not found');
  }
  const session = snap.data() as PaymentSessionDoc;

  return {
    sessionId: session.id,
    propertyId: session.propertyId,
    targetType: session.targetType,
    targetId: session.targetId,
    amountCentavos: session.amountCentavos,
    currency: session.currency,
    status: session.status,
    methodHint: session.methodHint,
  };
});

export const simulatePaymongoWebhook = onCall(async (request): Promise<SimulateWebhookResponse> => {
  if (!isDevSimulatorAllowed()) {
    throw new HttpsError(
      'failed-precondition',
      'Dev payment simulator is available only when PAYMONGO_SECRET_KEY is unset in emulator/dev mode',
    );
  }

  const input = parseSchema(SimulateWebhookInputSchema, request.data);
  const sessionRef = await resolveSessionDocRef({
    propertyId: input.propertyId,
    sessionId: input.sessionId,
  });
  if (!sessionRef) {
    throw new HttpsError('not-found', 'Payment session not found');
  }

  const snap = await sessionRef.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Payment session not found');
  }
  const session = snap.data() as PaymentSessionDoc;

  const syntheticEvent: ParsedWebhookEvent = {
    eventId: `evt_sim_${crypto.randomUUID()}`,
    eventType: input.eventType,
    providerSessionId: session.paymongoSessionId,
    metadata: {
      propertyId: session.propertyId,
      sessionId: session.id,
      targetType: session.targetType,
      targetId: session.targetId,
    },
  };

  const outcome = await processPaymongoWebhookEvent(syntheticEvent);
  return {
    ok: true,
    eventId: outcome.eventId,
    sessionId: outcome.sessionId,
    status: outcome.status,
    targetType: outcome.targetType,
    targetId: outcome.targetId,
  };
});
