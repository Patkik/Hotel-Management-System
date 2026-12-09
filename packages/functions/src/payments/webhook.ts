import crypto from 'node:crypto';
import {
  assertCentavos,
  buildReceiptNumber,
  CURRENCY,
  generateConfirmationCode,
  GetDevPaymentSessionSchema,
  nightsOf,
  resolvePropertyReceiptHeader,
  SimulateWebhookInputSchema,
  transitionBooking,
  type BookingDoc,
  type BookingSource,
  type EventBookingDoc,
  type FnbOrderDoc,
  type GetDevPaymentSessionResponse,
  type HoldDoc,
  type PaymentSessionDoc,
  type PaymentStatus,
  type PaymentTargetType,
  type PropertyDoc,
  type RoomCategoryDoc,
  type SimulateWebhookResponse,
  type SpaAppointmentDoc,
} from '@hms/domain';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import type { DocumentReference } from 'firebase-admin/firestore';
import { isDevSimulatorAllowed, isEmulatorOnly } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import {
  logCriticalAnomaly,
  logStructured,
  type StructuredLogFields,
} from '../observability/logger';
import {
  generateStayToken,
  hashStayToken,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeWebhookEvent,
} from '../transactions/slotLock';
import type { ParsedWebhookEvent } from './gateway';
import { computeBookingPaymentSummary, writeTransactionEntry } from './ledger';
import { defaultPaymentGateway } from './paymongoClient';
import { timestampLikeToMs } from './sessions';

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
  targetType: PaymentTargetType;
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
      : preSession.targetType === 'fnb_order'
        ? propRef.collection('fnbOrders').doc(preSession.targetId)
        : preSession.targetType === 'event_booking'
          ? propRef.collection('eventBookings').doc(preSession.targetId)
          : preSession.targetType === 'spa_appointment'
            ? propRef.collection('spaAppointments').doc(preSession.targetId)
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

  let criticalAnomaly: { message: string; fields: StructuredLogFields } | null = null;

  const outcome = await db.runTransaction(async (tx): Promise<ProcessWebhookOutcome> => {
    criticalAnomaly = null;
    const refsToRead: DocumentReference[] = [webhookEventRef, propRef, sessionRef, targetRef];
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
    const propSnap = snaps.get(propRef.path);
    const propertyBusinessDate = propSnap?.exists
      ? (propSnap.data() as PropertyDoc).businessDate
      : undefined;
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

    const providerPaymentRef = event.providerPaymentId ?? session.paymongoPaymentId ?? null;
    const providerLedgerRef =
      event.providerPaymentId ?? event.providerSessionId ?? session.paymongoSessionId;

    const isPaid =
      event.eventType === 'checkout_session.payment.paid' ||
      event.eventType === 'payment.paid';

    if (event.eventType === 'payment.failed') {
      if (session.status === 'paid') {
        writeWebhookEvent(tx, webhookEventRef, {
          eventId: event.eventId,
          type: event.eventType,
          sessionId: session.id,
          status: 'ignored',
        });
        writeAuditLog(tx, propertyId, {
          actorUid: 'paymongo',
          actorRole: 'webhook',
          action: 'payment.failed_ignored_already_paid',
          targetPath: sessionRef.path,
          metadata: {
            sessionId: session.id,
            targetType: session.targetType,
            targetId: session.targetId,
          },
        });
        return {
          eventId: event.eventId,
          sessionId: session.id,
          propertyId,
          status: 'paid',
          targetType: session.targetType,
          targetId: session.targetId,
          alreadyProcessed: false,
        };
      }

      tx.update(sessionRef, {
        status: 'failed',
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeWebhookEvent(tx, webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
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
      writeWebhookEvent(tx, webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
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

    if (session.targetType === 'fnb_order') {
      const order = targetSnap.exists ? (targetSnap.data() as FnbOrderDoc) : null;
      if (order && order.paymentStatus !== 'paid') {
        tx.update(targetRef, {
          paymentStatus: 'paid',
          updatedAt: FieldValue.serverTimestamp(),
        });
        writeTransactionEntry(tx, propertyId, {
          bookingId: order.bookingId ?? order.id,
          paymentSessionId: session.id,
          type: 'paymongo_payment',
          direction: 'credit',
          amountCentavos: session.amountCentavos,
          providerRef: providerLedgerRef,
          reason: `PayMongo F&B settlement (${order.orderNumber})`,
          actorUid: 'paymongo',
          businessDate: propertyBusinessDate ?? order.businessDate,
        });
      }

      tx.update(sessionRef, {
        status: 'paid',
        paymongoPaymentId: providerPaymentRef,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeWebhookEvent(tx, webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
        status: 'processed',
      });

      writeAuditLog(tx, propertyId, {
        actorUid: 'paymongo',
        actorRole: 'webhook',
        action: 'fnb.payment_paid',
        targetPath: targetRef.path,
        metadata: {
          orderId: session.targetId,
          orderNumber: order?.orderNumber ?? null,
          sessionId: session.id,
          amountCentavos: session.amountCentavos,
        },
      });
    } else if (session.targetType === 'event_booking') {
      const ev = targetSnap.exists ? (targetSnap.data() as EventBookingDoc) : null;
      if (ev && ev.status !== 'cancelled') {
        const nextPaid = assertCentavos(ev.paidCentavos + session.amountCentavos);
        const nextBalance = Math.max(0, ev.totalCentavos - nextPaid);
        const nextPaymentStatus: PaymentStatus =
          nextBalance === 0 ? 'paid' : nextPaid > 0 ? 'partially_paid' : 'unpaid';
        tx.update(targetRef, {
          paidCentavos: nextPaid,
          balanceCentavos: nextBalance,
          paymentStatus: nextPaymentStatus,
          status: ev.status === 'tentative' || ev.status === 'inquiry' ? 'confirmed' : ev.status,
          updatedAt: FieldValue.serverTimestamp(),
        });
        writeTransactionEntry(tx, propertyId, {
          bookingId: ev.id,
          paymentSessionId: session.id,
          type: 'paymongo_payment',
          direction: 'credit',
          amountCentavos: session.amountCentavos,
          providerRef: providerLedgerRef,
          reason: `PayMongo Event settlement (${ev.eventNumber})`,
          actorUid: 'paymongo',
          businessDate: propertyBusinessDate ?? ev.dateKey,
        });
      }
      tx.update(sessionRef, {
        status: 'paid',
        paymongoPaymentId: providerPaymentRef,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeWebhookEvent(tx, webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
        status: 'processed',
      });
      writeAuditLog(tx, propertyId, {
        actorUid: 'paymongo',
        actorRole: 'webhook',
        action: 'events.payment_paid',
        targetPath: targetRef.path,
        metadata: {
          eventBookingId: session.targetId,
          eventNumber: ev?.eventNumber ?? null,
          sessionId: session.id,
          amountCentavos: session.amountCentavos,
        },
      });
    } else if (session.targetType === 'spa_appointment') {
      const app = targetSnap.exists ? (targetSnap.data() as SpaAppointmentDoc) : null;
      if (app && app.status !== 'cancelled' && app.status !== 'no_show') {
        tx.update(targetRef, {
          paymentStatus: 'paid',
          status: app.status === 'requested' ? 'confirmed' : app.status,
          updatedAt: FieldValue.serverTimestamp(),
        });
        writeTransactionEntry(tx, propertyId, {
          bookingId: app.bookingId ?? app.id,
          paymentSessionId: session.id,
          type: 'paymongo_payment',
          direction: 'credit',
          amountCentavos: session.amountCentavos,
          providerRef: providerLedgerRef,
          reason: `PayMongo Spa settlement (${app.appointmentNumber})`,
          actorUid: 'paymongo',
          businessDate: propertyBusinessDate ?? app.dateKey,
        });
      }
      tx.update(sessionRef, {
        status: 'paid',
        paymongoPaymentId: providerPaymentRef,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeWebhookEvent(tx, webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
        status: 'processed',
      });
      writeAuditLog(tx, propertyId, {
        actorUid: 'paymongo',
        actorRole: 'webhook',
        action: 'spa.payment_paid',
        targetPath: targetRef.path,
        metadata: {
          appointmentId: session.targetId,
          appointmentNumber: app?.appointmentNumber ?? null,
          sessionId: session.id,
          amountCentavos: session.amountCentavos,
        },
      });
    } else if (session.targetType === 'hold') {
      if (!targetSnap.exists) {
        tx.update(sessionRef, {
          status: 'paid',
          paymongoPaymentId: providerPaymentRef,
          paidAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        writeWebhookEvent(tx, webhookEventRef, {
          eventId: event.eventId,
          type: event.eventType,
          sessionId: session.id,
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
        criticalAnomaly = {
          message: 'payment.late_after_hold_expiry',
          fields: {
            propertyId,
            operation: 'processPaymongoWebhookEvent',
            actorUid: 'paymongo',
            actorRole: 'webhook',
            holdId: session.targetId,
            sessionId: session.id,
            amountCentavos: session.amountCentavos,
            outcome: 'rejected',
          },
        };
      } else {
        const hold = targetSnap.data() as HoldDoc;
        if (hold.status === 'active') {
          const expiresAtMs = timestampLikeToMs(hold.expiresAt);
          if (expiresAtMs !== null && expiresAtMs <= Date.now()) {
            for (const dateKey of holdNights) {
              const availRef = propRef
                .collection('availability')
                .doc(`${hold.categoryId}_${dateKey}`);
              const availSnap = snaps.get(availRef.path);
              if (availSnap?.exists) {
                const currentActiveHolds = Number(availSnap.data()?.activeHolds ?? 0);
                tx.update(availRef, {
                  activeHolds: Math.max(0, currentActiveHolds - 1),
                });
              }
              if (hold.roomId) {
                const schedRef = propRef
                  .collection('roomSchedules')
                  .doc(`${hold.roomId}_${dateKey}`);
                const schedSnap = snaps.get(schedRef.path);
                if (schedSnap?.exists && schedSnap.data()?.holdId === hold.id) {
                  tx.delete(schedRef);
                }
              }
            }

            tx.update(targetRef, {
              status: 'expired',
              updatedAt: FieldValue.serverTimestamp(),
            });

            tx.update(sessionRef, {
              status: 'paid',
              paymongoPaymentId: providerPaymentRef,
              paidAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });

            writeWebhookEvent(tx, webhookEventRef, {
              eventId: event.eventId,
              type: event.eventType,
              sessionId: session.id,
              status: 'processed',
            });

            writeAuditLog(tx, propertyId, {
              actorUid: 'paymongo',
              actorRole: 'webhook',
              action: 'payment.late_after_hold_expiry',
              targetPath: targetRef.path,
              metadata: {
                requiresRefund: true,
                reason: 'expired_inline',
                holdId: hold.id,
                holdStatus: hold.status,
                sessionId: session.id,
                amountCentavos: session.amountCentavos,
              },
            });

            enqueueNotificationOutbox(tx, propertyId, {
              eventType: 'staff_alert_late_payment',
              recipientType: 'staff',
              holdId: hold.id,
              sessionId: session.id,
              deliveryPayload: {
                requiresRefund: true,
                amountCentavos: session.amountCentavos,
              },
            });

            criticalAnomaly = {
              message: 'payment.late_after_hold_expiry',
              fields: {
                propertyId,
                operation: 'processPaymongoWebhookEvent',
                actorUid: 'paymongo',
                actorRole: 'webhook',
                holdId: hold.id,
                sessionId: session.id,
                amountCentavos: session.amountCentavos,
                outcome: 'rejected',
              },
            };
          } else {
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

            writeTransactionEntry(tx, propertyId, {
              bookingId: newBookingRef.id,
              paymentSessionId: null,
              type: 'stay_charge',
              direction: 'debit',
              amountCentavos: totalCentavos,
              providerRef: null,
              reason: `Converted hold room charge (${hold.checkIn} to ${hold.checkOut})`,
              actorUid: hold.createdByUid,
              businessDate: propertyBusinessDate,
            });

            writeTransactionEntry(tx, propertyId, {
              bookingId: newBookingRef.id,
              paymentSessionId: session.id,
              type: 'paymongo_payment',
              direction: 'credit',
              amountCentavos: paidCentavos,
              providerRef: providerLedgerRef,
              reason: 'PayMongo hold deposit settlement',
              actorUid: 'paymongo',
              businessDate: propertyBusinessDate,
            });

            enqueueNotificationOutbox(tx, propertyId, {
              eventType: 'hold_converted',
              recipientType: 'guest',
              bookingId: newBookingRef.id,
              holdId: hold.id,
              sessionId: session.id,
              confirmationCode,
              deliveryPayload: {
                stayPortalPath: `/stay/${rawStayToken}?propertyId=${encodeURIComponent(propertyId)}`,
              },
            });

            tx.update(targetRef, {
              status: 'converted',
              bookingId: newBookingRef.id,
              updatedAt: FieldValue.serverTimestamp(),
            });

            tx.update(sessionRef, {
              status: 'paid',
              paymongoPaymentId: providerPaymentRef,
              paidAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });

            writeWebhookEvent(tx, webhookEventRef, {
              eventId: event.eventId,
              type: event.eventType,
              sessionId: session.id,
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
          }
        } else if (hold.status === 'expired' || hold.status === 'cancelled') {
          tx.update(sessionRef, {
            status: 'paid',
            paymongoPaymentId: providerPaymentRef,
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          writeWebhookEvent(tx, webhookEventRef, {
            eventId: event.eventId,
            type: event.eventType,
            sessionId: session.id,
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
          criticalAnomaly = {
            message: 'payment.late_after_hold_expiry',
            fields: {
              propertyId,
              operation: 'processPaymongoWebhookEvent',
              actorUid: 'paymongo',
              actorRole: 'webhook',
              holdId: hold.id,
              sessionId: session.id,
              amountCentavos: session.amountCentavos,
              outcome: 'rejected',
            },
          };
        } else {
          tx.update(sessionRef, {
            status: 'paid',
            paymongoPaymentId: providerPaymentRef,
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          writeWebhookEvent(tx, webhookEventRef, {
            eventId: event.eventId,
            type: event.eventType,
            sessionId: session.id,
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
          const nextPaid = assertCentavos(booking.paidCentavos + session.amountCentavos);
          const summary = computeBookingPaymentSummary({
            totalCentavos: booking.totalCentavos,
            paidCentavos: nextPaid,
            refundedCentavos: booking.refundedCentavos ?? 0,
          });
          tx.update(targetRef, {
            paidCentavos: nextPaid,
            balanceCentavos: summary.balanceCentavos,
            overpaidCentavos: summary.overpaidCentavos,
            paymentStatus: summary.paymentStatus,
            updatedAt: FieldValue.serverTimestamp(),
          });
          writeTransactionEntry(tx, propertyId, {
            bookingId: booking.id,
            paymentSessionId: session.id,
            type: 'paymongo_payment',
            direction: 'credit',
            amountCentavos: session.amountCentavos,
            providerRef: providerLedgerRef,
            reason: `Late PayMongo payment on ${booking.status} booking (${session.methodHint})`,
            actorUid: 'paymongo',
            businessDate: propertyBusinessDate,
          });
          auditAction = 'payment.late_after_booking_cancelled';
          extraAuditMeta = {
            bookingStatus: booking.status,
            requiresRefund: true,
          };
          enqueueNotificationOutbox(tx, propertyId, {
            eventType: 'staff_alert_late_payment',
            recipientType: 'staff',
            bookingId: booking.id,
            sessionId: session.id,
            confirmationCode: booking.confirmationCode,
            deliveryPayload: {
              requiresRefund: true,
              amountCentavos: session.amountCentavos,
            },
          });
        } else {
          const nextPaid = assertCentavos(booking.paidCentavos + session.amountCentavos);
          const summary = computeBookingPaymentSummary({
            totalCentavos: booking.totalCentavos,
            paidCentavos: nextPaid,
            refundedCentavos: booking.refundedCentavos ?? 0,
          });
          const nextBalance = summary.balanceCentavos;
          const nextPaymentStatus: PaymentStatus = summary.paymentStatus;
          const nextStatus =
            booking.status === 'pending_payment'
              ? transitionBooking('pending_payment', 'confirm_payment')
              : booking.status;

          const bookingUpdate: Record<string, unknown> = {
            paidCentavos: nextPaid,
            balanceCentavos: nextBalance,
            overpaidCentavos: summary.overpaidCentavos,
            paymentStatus: nextPaymentStatus,
            status: nextStatus,
            updatedAt: FieldValue.serverTimestamp(),
          };

          writeTransactionEntry(tx, propertyId, {
            bookingId: booking.id,
            paymentSessionId: session.id,
            type: 'paymongo_payment',
            direction: 'credit',
            amountCentavos: session.amountCentavos,
            providerRef: providerLedgerRef,
            reason: `PayMongo payment (${session.methodHint})`,
            actorUid: 'paymongo',
            businessDate: propertyBusinessDate,
          });

          if (booking.status === 'pending_payment') {
            enqueueNotificationOutbox(tx, propertyId, {
              eventType: 'booking_confirmed',
              recipientType: 'guest',
              bookingId: booking.id,
              sessionId: session.id,
              confirmationCode: booking.confirmationCode,
            });
          }

          if (summary.overpaidCentavos > 0) {
            const overpaidCentavos = summary.overpaidCentavos;
            bookingUpdate.overpaidCentavos = overpaidCentavos;
            enqueueNotificationOutbox(tx, propertyId, {
              eventType: 'staff_alert_overpayment',
              recipientType: 'staff',
              bookingId: booking.id,
              sessionId: session.id,
              confirmationCode: booking.confirmationCode,
              deliveryPayload: {
                requiresRefund: true,
                overpaidCentavos,
              },
            });
            writeAuditLog(tx, propertyId, {
              actorUid: 'paymongo',
              actorRole: 'webhook',
              action: 'payment.overpaid',
              targetPath: targetRef.path,
              metadata: {
                bookingId: session.targetId,
                sessionId: session.id,
                amountCentavos: session.amountCentavos,
                overpaidCentavos,
                requiresRefund: true,
              },
            });
            criticalAnomaly = {
              message: 'payment.overpaid',
              fields: {
                propertyId,
                operation: 'processPaymongoWebhookEvent',
                actorUid: 'paymongo',
                actorRole: 'webhook',
                bookingId: session.targetId,
                sessionId: session.id,
                amountCentavos: overpaidCentavos,
                outcome: 'ok',
              },
            };
          }

          tx.update(targetRef, bookingUpdate);
        }
      }

      tx.update(sessionRef, {
        status: 'paid',
        paymongoPaymentId: providerPaymentRef,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeWebhookEvent(tx, webhookEventRef, {
        eventId: event.eventId,
        type: event.eventType,
        sessionId: session.id,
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

  if (criticalAnomaly !== null) {
    const anomaly: { message: string; fields: StructuredLogFields } = criticalAnomaly;
    logCriticalAnomaly(anomaly.message, anomaly.fields);
  }

  return outcome;
}

export const paymongoWebhook = onRequest(async (req, res) => {
  const startedAt = Date.now();
  if (req.method !== 'POST') {
    logStructured('warn', 'paymongoWebhook rejected invalid method', {
      operation: 'paymongoWebhook',
      outcome: 'rejected',
      errorCode: 'method_not_allowed',
      durationMs: Date.now() - startedAt,
    });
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
    logStructured('warn', 'paymongoWebhook invalid or expired signature', {
      operation: 'paymongoWebhook',
      outcome: 'rejected',
      errorCode: 'unauthenticated',
      durationMs: Date.now() - startedAt,
    });
    res.status(401).json({ error: 'Invalid or expired PayMongo webhook signature' });
    return;
  }

  let parsedEvent: ParsedWebhookEvent;
  try {
    parsedEvent = defaultPaymentGateway.parseWebhookEvent(rawBody);
  } catch (err) {
    if (err instanceof SyntaxError) {
      logStructured('warn', 'paymongoWebhook malformed JSON payload', {
        operation: 'paymongoWebhook',
        outcome: 'rejected',
        errorCode: 'invalid_json',
        durationMs: Date.now() - startedAt,
      });
      res.status(400).json({ error: 'Malformed webhook JSON payload' });
      return;
    }
    logStructured('error', 'paymongoWebhook failed to parse payload', {
      operation: 'paymongoWebhook',
      outcome: 'error',
      errorCode: 'parse_error',
      durationMs: Date.now() - startedAt,
    });
    res.status(500).json({ error: err instanceof Error ? err.message : 'Webhook processing failed' });
    return;
  }

  try {
    const outcome = await processPaymongoWebhookEvent(parsedEvent);
    logStructured('info', 'paymongoWebhook processed', {
      propertyId: outcome.propertyId,
      operation: 'paymongoWebhook',
      actorUid: 'paymongo',
      actorRole: 'webhook',
      sessionId: outcome.sessionId,
      ...(outcome.targetType === 'booking'
        ? { bookingId: outcome.targetId }
        : { holdId: outcome.targetId }),
      outcome: outcome.alreadyProcessed ? 'replayed' : 'ok',
      durationMs: Date.now() - startedAt,
    });
    res.status(200).json({ ok: true, ...outcome });
  } catch (err) {
    if (err instanceof HttpsError && err.code === 'not-found') {
      logStructured('info', 'paymongoWebhook ignored unknown session', {
        propertyId: parsedEvent.metadata.propertyId,
        operation: 'paymongoWebhook',
        sessionId: parsedEvent.metadata.sessionId,
        outcome: 'ignored',
        errorCode: 'not_found',
        durationMs: Date.now() - startedAt,
      });
      res.status(200).json({ ok: true, ignored: true });
      return;
    }
    logStructured('error', 'paymongoWebhook processing failed', {
      propertyId: parsedEvent.metadata.propertyId,
      operation: 'paymongoWebhook',
      sessionId: parsedEvent.metadata.sessionId,
      outcome: 'error',
      errorCode: err instanceof HttpsError ? err.code : 'internal',
      durationMs: Date.now() - startedAt,
    });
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

  const propRef = db.collection('properties').doc(session.propertyId);
  const targetRef =
    session.targetType === 'hold'
      ? propRef.collection('holds').doc(session.targetId)
      : session.targetType === 'fnb_order'
        ? propRef.collection('fnbOrders').doc(session.targetId)
        : session.targetType === 'event_booking'
          ? propRef.collection('eventBookings').doc(session.targetId)
          : session.targetType === 'spa_appointment'
            ? propRef.collection('spaAppointments').doc(session.targetId)
            : propRef.collection('bookings').doc(session.targetId);

  const [propSnap, targetSnap] = await Promise.all([propRef.get(), targetRef.get()]);
  const propData = propSnap.exists ? (propSnap.data() as PropertyDoc) : null;
  const propertyHeader = resolvePropertyReceiptHeader(propData);
  const paidAtMs = timestampLikeToMs(session.paidAt);

  const baseResponse: GetDevPaymentSessionResponse = {
    sessionId: session.id,
    propertyId: session.propertyId,
    targetType: session.targetType,
    targetId: session.targetId,
    amountCentavos: session.amountCentavos,
    currency: session.currency,
    status: session.status,
    methodHint: session.methodHint,
    paymongoSessionId: session.paymongoSessionId,
    paymongoPaymentId: session.paymongoPaymentId ?? null,
    propertyHeader,
    paidAtMs,
  };

  if (!targetSnap.exists) {
    return baseResponse;
  }

  if (session.targetType === 'fnb_order') {
    const order = targetSnap.data() as FnbOrderDoc;
    const isPaid = session.status === 'paid' || order.paymentStatus === 'paid';
    const paidCentavos = isPaid ? order.totalCentavos : 0;
    const balanceCentavos = Math.max(0, order.totalCentavos - paidCentavos);
    return {
      ...baseResponse,
      receiptNumber: buildReceiptNumber(
        isPaid ? 'OR' : 'AR',
        order.orderNumber,
        session.id,
      ),
      confirmationCode: order.orderNumber,
      guestName: order.guestName,
      categoryName: 'Casa Mabini Café & Dining',
      checkIn: order.businessDate,
      checkOut: order.businessDate,
      nights: 1,
      totalCentavos: order.totalCentavos,
      paidCentavos,
      balanceCentavos,
      extrasTotalCentavos: order.totalCentavos,
      folioExtras: order.items.map((item, idx) => ({
        id: `${item.menuItemId}_${idx}`,
        category: 'breakfast',
        label: item.name,
        unitPriceCentavos: item.unitPriceCentavos,
        quantity: item.quantity,
        totalCentavos: item.lineTotalCentavos,
      })),
    };
  }

  if (session.targetType === 'event_booking') {
    const ev = targetSnap.data() as EventBookingDoc;
    const isPaid = session.status === 'paid' || ev.paymentStatus === 'paid';
    return {
      ...baseResponse,
      receiptNumber: buildReceiptNumber(isPaid ? 'OR' : 'AR', ev.eventNumber, session.id),
      confirmationCode: ev.eventNumber,
      guestName: ev.organizerName,
      categoryName: `Events: ${ev.spaceName}`,
      checkIn: ev.dateKey,
      checkOut: ev.dateKey,
      nights: 1,
      totalCentavos: ev.totalCentavos,
      paidCentavos: ev.paidCentavos,
      balanceCentavos: ev.balanceCentavos,
    };
  }

  if (session.targetType === 'spa_appointment') {
    const app = targetSnap.data() as SpaAppointmentDoc;
    const isPaid = session.status === 'paid' || app.paymentStatus === 'paid';
    const paidCentavos = isPaid ? app.priceCentavos : 0;
    return {
      ...baseResponse,
      receiptNumber: buildReceiptNumber(isPaid ? 'OR' : 'AR', app.appointmentNumber, session.id),
      confirmationCode: app.appointmentNumber,
      guestName: app.guestName,
      categoryName: `Spa: ${app.treatmentName}`,
      checkIn: app.dateKey,
      checkOut: app.dateKey,
      nights: 1,
      totalCentavos: app.priceCentavos,
      paidCentavos,
      balanceCentavos: Math.max(0, app.priceCentavos - paidCentavos),
    };
  }

  if (session.targetType === 'booking') {
    const booking = targetSnap.data() as BookingDoc;
    const catSnap = await propRef.collection('roomCategories').doc(booking.categoryId).get();
    const categoryName = catSnap.exists
      ? ((catSnap.data() as RoomCategoryDoc).name ?? booking.categoryId)
      : booking.categoryId;

    return {
      ...baseResponse,
      receiptNumber: buildReceiptNumber(
        session.status === 'paid' ? 'OR' : 'AR',
        booking.confirmationCode,
        session.id,
      ),
      confirmationCode: booking.confirmationCode,
      guestName: booking.guest.fullName,
      categoryName,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      nights: booking.nights,
      totalCentavos: booking.totalCentavos,
      paidCentavos: booking.paidCentavos,
      balanceCentavos: booking.balanceCentavos,
      extrasTotalCentavos: booking.extrasTotalCentavos ?? 0,
      folioExtras: (booking.folioExtras ?? [])
        .filter((e) => e.status === 'active')
        .map((e) => ({
          id: e.id,
          category: e.category,
          label: e.label,
          unitPriceCentavos: e.unitPriceCentavos,
          quantity: e.quantity,
          totalCentavos: e.totalCentavos,
        })),
    };
  }

  const hold = targetSnap.data() as HoldDoc;
  const [catSnap, convertedBookingSnap] = await Promise.all([
    propRef.collection('roomCategories').doc(hold.categoryId).get(),
    hold.status === 'converted' && hold.bookingId
      ? propRef.collection('bookings').doc(hold.bookingId).get()
      : Promise.resolve(null),
  ]);
  const categoryName = catSnap.exists
    ? ((catSnap.data() as RoomCategoryDoc).name ?? hold.categoryId)
    : hold.categoryId;

  if (convertedBookingSnap?.exists) {
    const booking = convertedBookingSnap.data() as BookingDoc;
    return {
      ...baseResponse,
      receiptNumber: buildReceiptNumber(
        session.status === 'paid' ? 'OR' : 'AR',
        booking.confirmationCode,
        session.id,
      ),
      confirmationCode: booking.confirmationCode,
      guestName: booking.guest.fullName,
      categoryName,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      nights: booking.nights,
      totalCentavos: booking.totalCentavos,
      paidCentavos: booking.paidCentavos,
      balanceCentavos: booking.balanceCentavos,
      extrasTotalCentavos: booking.extrasTotalCentavos ?? 0,
      folioExtras: (booking.folioExtras ?? [])
        .filter((e) => e.status === 'active')
        .map((e) => ({
          id: e.id,
          category: e.category,
          label: e.label,
          unitPriceCentavos: e.unitPriceCentavos,
          quantity: e.quantity,
          totalCentavos: e.totalCentavos,
        })),
    };
  }

  const holdNights = nightsOf(hold.checkIn, hold.checkOut).length;
  const holdPaidCentavos = session.status === 'paid' ? session.amountCentavos : 0;
  const holdBalanceCentavos = Math.max(0, hold.amountCentavos - holdPaidCentavos);

  return {
    ...baseResponse,
    receiptNumber: buildReceiptNumber(
      session.status === 'paid' ? 'OR' : 'AR',
      hold.id,
      session.id,
    ),
    confirmationCode: hold.id,
    guestName: hold.guestName,
    categoryName,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    nights: holdNights,
    totalCentavos: hold.amountCentavos,
    paidCentavos: holdPaidCentavos,
    balanceCentavos: holdBalanceCentavos,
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
    providerPaymentId:
      input.eventType === 'checkout_session.payment.paid'
        ? `pay_dev_${session.id}`
        : null,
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
