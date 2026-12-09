import type { Transaction } from 'firebase-admin/firestore';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import type { NotificationOutboxDoc, OutboxEventType } from '@hms/domain';
import { FieldValue, db } from '../firebase';
import { logStructured } from '../observability/logger';
import { fourteenDaysFromNowTimestamp } from '../transactions/slotLock';

const MAX_OUTBOX_ATTEMPTS = 5;
const TRANSPORT_TIMEOUT_MS = 8_000;

export interface EnqueueNotificationOutboxInput {
  eventType: OutboxEventType;
  recipientType: 'guest' | 'staff';
  bookingId?: string | null;
  holdId?: string | null;
  sessionId?: string | null;
  confirmationCode?: string | null;
  deliveryPayload?: Record<string, string | number | boolean | null> | null;
}

export interface NotificationTransportResult {
  transport: 'resend' | 'webhook' | 'emulator_log';
  providerMessageId?: string;
}

export interface NotificationTransport {
  send(item: NotificationOutboxDoc): Promise<NotificationTransportResult>;
}

const EVENT_SUBJECTS: Record<OutboxEventType, string> = {
  booking_confirmed: 'Casa Mabini Boutique Hotel — Booking Confirmed',
  hold_converted: 'Casa Mabini Boutique Hotel — Hold Converted to Reservation',
  booking_cancelled: 'Casa Mabini Boutique Hotel — Reservation Cancelled',
  payment_refunded: 'Casa Mabini Boutique Hotel — Payment Refund Issued',
  staff_alert_late_payment: '[Staff Alert] Late Payment Received After Expiry',
  staff_alert_overpayment: '[Staff Alert] Overpayment Detected on Folio',
  fnb_order_placed: 'Casa Mabini Café — Order Received',
  fnb_order_ready: 'Casa Mabini Café — Your Order Is Ready',
  concierge_ticket_updated: 'Casa Mabini Concierge — Request Update',
  spa_appointment_confirmed: 'Casa Mabini Spa — Appointment Confirmed',
  event_booking_confirmed: 'Casa Mabini Events — Function Space Confirmed',
};

function createDefaultNotificationTransport(): NotificationTransport {
  return {
    async send(item: NotificationOutboxDoc): Promise<NotificationTransportResult> {
      const resendApiKey = process.env.RESEND_API_KEY?.trim() ?? '';
      const emailFrom = process.env.HMS_EMAIL_FROM?.trim() ?? '';
      const recipientEmail =
        typeof item.deliveryPayload?.guestEmail === 'string'
          ? item.deliveryPayload.guestEmail.trim()
          : '';

      if (resendApiKey && emailFrom && recipientEmail) {
        const subject = item.confirmationCode
          ? `${EVENT_SUBJECTS[item.eventType]} (${item.confirmationCode})`
          : EVENT_SUBJECTS[item.eventType];
        const stayPath =
          typeof item.deliveryPayload?.stayPortalPath === 'string'
            ? item.deliveryPayload.stayPortalPath
            : null;
        const appOrigin = (process.env.APP_BASE_URL ?? 'https://casamabini.ph').replace(/\/$/, '');
        const textLines = [
          subject,
          item.confirmationCode ? `Reference: ${item.confirmationCode}` : null,
          stayPath ? `Manage your stay: ${appOrigin}${stayPath}` : null,
          'Casa Mabini Boutique Hotel · 1420 A. Mabini St., Ermita, Manila',
        ].filter((line): line is string => Boolean(line));

        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: emailFrom,
            to: [recipientEmail],
            subject,
            text: textLines.join('\n'),
          }),
          signal: AbortSignal.timeout(TRANSPORT_TIMEOUT_MS),
        });
        if (!res.ok) {
          throw new Error(`Resend API error (${res.status})`);
        }
        const body = (await res.json()) as { id?: string };
        return { transport: 'resend', providerMessageId: body.id };
      }

      const webhookUrl = process.env.HMS_NOTIFICATION_WEBHOOK_URL?.trim() ?? '';
      if (webhookUrl) {
        const webhookSecret = process.env.HMS_NOTIFICATION_WEBHOOK_SECRET?.trim() ?? '';
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(webhookSecret ? { Authorization: `Bearer ${webhookSecret}` } : {}),
          },
          body: JSON.stringify({
            outboxId: item.id,
            propertyId: item.propertyId,
            eventType: item.eventType,
            recipientType: item.recipientType,
            bookingId: item.bookingId,
            holdId: item.holdId,
            sessionId: item.sessionId,
            confirmationCode: item.confirmationCode,
            deliveryPayload: item.deliveryPayload,
          }),
          signal: AbortSignal.timeout(TRANSPORT_TIMEOUT_MS),
        });
        if (!res.ok) {
          throw new Error(`Notification webhook error (${res.status})`);
        }
        return { transport: 'webhook' };
      }

      return { transport: 'emulator_log' };
    },
  };
}

let activeTransport: NotificationTransport = createDefaultNotificationTransport();

export function setNotificationTransport(transport: NotificationTransport | null): void {
  activeTransport = transport ?? createDefaultNotificationTransport();
}

/**
 * Enqueues a transactional notification outbox entry for asynchronous delivery.
 */
export function enqueueNotificationOutbox(
  tx: Transaction,
  propertyId: string,
  entry: EnqueueNotificationOutboxInput,
): string {
  const outboxRef = db
    .collection('properties')
    .doc(propertyId)
    .collection('notificationOutbox')
    .doc();

  const doc: Omit<NotificationOutboxDoc, 'sentAt' | 'expireAt' | 'createdAt' | 'updatedAt'> & {
    sentAt: null;
    expireAt: unknown;
    createdAt: unknown;
    updatedAt: unknown;
  } = {
    id: outboxRef.id,
    propertyId,
    eventType: entry.eventType,
    status: 'pending',
    recipientType: entry.recipientType,
    bookingId: entry.bookingId ?? null,
    holdId: entry.holdId ?? null,
    sessionId: entry.sessionId ?? null,
    confirmationCode: entry.confirmationCode ?? null,
    deliveryPayload: entry.deliveryPayload ?? null,
    attemptCount: 0,
    lastError: null,
    sentAt: null,
    expireAt: fourteenDaysFromNowTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  tx.set(outboxRef, doc);
  return outboxRef.id;
}

type ClaimResult =
  | { kind: 'skipped' }
  | { kind: 'dead_letter' }
  | {
      kind: 'claimed';
      item: NotificationOutboxDoc;
      nextAttemptCount: number;
    };

/**
 * Claims, dispatches through the configured NotificationTransport, and completes an outbox
 * document using transactional claim fencing and ephemeral token/PII wiping on completion.
 */
export async function deliverOutboxItem(
  propertyId: string,
  outboxId: string,
): Promise<'sent' | 'skipped' | 'dead_letter'> {
  const startedAt = Date.now();
  const outboxRef = db
    .collection('properties')
    .doc(propertyId)
    .collection('notificationOutbox')
    .doc(outboxId);

  const claim = await db.runTransaction(async (tx): Promise<ClaimResult> => {
    const snap = await tx.get(outboxRef);
    if (!snap.exists) {
      return { kind: 'skipped' };
    }

    const item = snap.data() as NotificationOutboxDoc;
    if (item.status !== 'pending') {
      return { kind: 'skipped' };
    }

    const currentAttempts = item.attemptCount ?? 0;
    if (currentAttempts >= MAX_OUTBOX_ATTEMPTS) {
      tx.update(outboxRef, {
        status: 'dead_letter',
        lastError: item.lastError ?? 'Maximum outbox delivery attempts exceeded',
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { kind: 'dead_letter' };
    }

    const nextAttemptCount = currentAttempts + 1;
    tx.update(outboxRef, {
      status: 'sending',
      attemptCount: nextAttemptCount,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      kind: 'claimed',
      item,
      nextAttemptCount,
    };
  });

  if (claim.kind === 'skipped') {
    return 'skipped';
  }
  if (claim.kind === 'dead_letter') {
    logStructured('warn', 'Notification outbox item moved to dead_letter', {
      propertyId,
      operation: 'deliverOutboxItem',
      outboxId,
      outcome: 'rejected',
      durationMs: Date.now() - startedAt,
    });
    return 'dead_letter';
  }

  try {
    const dispatchResult = await activeTransport.send(claim.item);

    // Emit only non-PII structured telemetry (never log guest email, phone, or stay tokens).
    logStructured(
      'info',
      `Notification outbox dispatched (${claim.item.eventType} via ${dispatchResult.transport})`,
      {
        propertyId,
        operation: 'deliverOutboxItem',
        outboxId,
        bookingId: claim.item.bookingId ?? undefined,
        holdId: claim.item.holdId ?? undefined,
        sessionId: claim.item.sessionId ?? undefined,
        count: claim.nextAttemptCount,
        outcome: 'ok',
        durationMs: Date.now() - startedAt,
      },
    );

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(outboxRef);
      if (!snap.exists) {
        return;
      }
      const current = snap.data() as NotificationOutboxDoc;
      if (current.status !== 'sending') {
        return;
      }
      tx.update(outboxRef, {
        status: 'sent',
        sentAt: FieldValue.serverTimestamp(),
        deliveryPayload: null,
        lastError: null,
        expireAt: fourteenDaysFromNowTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    return 'sent';
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Outbox delivery failed';
    const deadLettered = claim.nextAttemptCount >= MAX_OUTBOX_ATTEMPTS;

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(outboxRef);
      if (!snap.exists) {
        return;
      }
      const current = snap.data() as NotificationOutboxDoc;
      if (current.status !== 'sending') {
        return;
      }
      tx.update(outboxRef, {
        status: deadLettered ? 'dead_letter' : 'pending',
        lastError: errorMessage,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    logStructured('error', 'Notification outbox delivery failed', {
      propertyId,
      operation: 'deliverOutboxItem',
      outboxId,
      bookingId: claim.item.bookingId ?? undefined,
      holdId: claim.item.holdId ?? undefined,
      sessionId: claim.item.sessionId ?? undefined,
      count: claim.nextAttemptCount,
      outcome: 'error',
      errorCode: deadLettered ? 'dead_letter' : 'delivery_failed',
      durationMs: Date.now() - startedAt,
    });

    if (deadLettered) {
      return 'dead_letter';
    }
    throw err;
  }
}

export const processNotificationOutbox = onDocumentCreated(
  { document: 'properties/{propertyId}/notificationOutbox/{outboxId}', retry: true },
  async (event) => {
    const { propertyId, outboxId } = event.params;
    if (!propertyId || !outboxId) {
      return;
    }
    await deliverOutboxItem(propertyId, outboxId);
  },
);
