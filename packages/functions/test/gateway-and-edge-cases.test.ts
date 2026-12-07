import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BookingActionRequest,
  BookingActionResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreatePaymentSessionRequest,
  CreatePaymentSessionResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
} from '@hms/domain';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { PaymongoGateway } from '../src/payments/paymongoClient';
import { getDevPaymentSession, simulatePaymongoWebhook } from '../src/payments/webhook';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_edges';
const BUSINESS_DATE = '2026-12-08';

describe('PaymongoGateway unit checks & edge-case booking/payment flows', () => {
  let frontDeskToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_edge', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
  });

  it('verifies live (li) and test (te) PayMongo HMAC-SHA256 signatures and rejects invalid buffers', () => {
    const gateway = new PaymongoGateway();
    const rawBody = Buffer.from('{"data":{"id":"evt_1"}}', 'utf8');
    const webhookSecret = 'whsec_test_123';
    const nowSec = 1_700_000_000;
    const digest = crypto
      .createHmac('sha256', webhookSecret)
      .update(Buffer.concat([Buffer.from(`${nowSec}.`), rawBody]))
      .digest('hex');

    expect(
      gateway.verifyWebhookSignature({
        signatureHeader: `t=${nowSec},te=${digest},li=`,
        rawBody,
        webhookSecret,
        secretKey: 'sk_test_abc',
        nowMs: nowSec * 1000,
      }),
    ).toBe(true);

    expect(
      gateway.verifyWebhookSignature({
        signatureHeader: `t=${nowSec},te=,li=${digest}`,
        rawBody,
        webhookSecret,
        secretKey: 'sk_live_abc',
        nowMs: nowSec * 1000,
      }),
    ).toBe(true);

    // Wrong key mode (te present when sk_live_) -> false
    expect(
      gateway.verifyWebhookSignature({
        signatureHeader: `t=${nowSec},te=${digest},li=`,
        rawBody,
        webhookSecret,
        secretKey: 'sk_live_abc',
        nowMs: nowSec * 1000,
      }),
    ).toBe(false);

    // Short malformed hex -> false (does not throw on timingSafeEqual)
    expect(
      gateway.verifyWebhookSignature({
        signatureHeader: `t=${nowSec},te=abcd,li=`,
        rawBody,
        webhookSecret,
        secretKey: 'sk_test_abc',
        nowMs: nowSec * 1000,
      }),
    ).toBe(false);
  });

  it('calls PayMongo v2 checkout_sessions endpoint with integer centavos PHP when PAYMONGO_SECRET_KEY is configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            id: 'cs_live_999',
            attributes: { checkout_url: 'https://checkout.paymongo.com/cs_live_999' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      const gateway = new PaymongoGateway('sk_test_mock_key');
      const out = await gateway.createCheckoutSession({
        propertyId: PROP_ID,
        sessionId: 'sess_1',
        targetType: 'booking',
        targetId: 'bk_1',
        amountCentavos: 350000,
        currency: 'PHP',
        methodHint: 'qrph',
        description: 'Room stay',
      });
      expect(out.paymongoSessionId).toBe('cs_live_999');
      expect(out.checkoutUrl).toBe('https://checkout.paymongo.com/cs_live_999');

      const [url, init] = fetchSpy.mock.calls[0]!;
      expect(url).toBe('https://api.paymongo.com/v1/checkout_sessions');
      const body = JSON.parse(String(init?.body)) as {
        data: {
          attributes: {
            line_items: Array<{ amount: number; currency: string }>;
            payment_method_types: string[];
            metadata: Record<string, string>;
          };
        };
      };
      expect(body.data.attributes.line_items[0]?.amount).toBe(350000);
      expect(body.data.attributes.line_items[0]?.currency).toBe('PHP');
      expect(body.data.attributes.payment_method_types).toEqual([
        'qrph',
        'gcash',
        'paymaya',
        'card',
      ]);
      expect(body.data.attributes.metadata.propertyId).toBe(PROP_ID);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('rejects getDevPaymentSession and simulatePaymongoWebhook with failed-precondition when PAYMONGO_SECRET_KEY is set', async () => {
    const prev = process.env.PAYMONGO_SECRET_KEY;
    process.env.PAYMONGO_SECRET_KEY = 'sk_live_prod';
    try {
      const fakeReq = {
        data: { sessionId: 'sess_1' },
      } as unknown as CallableRequest<{ sessionId: string }>;

      await expect(getDevPaymentSession.run(fakeReq)).rejects.toMatchObject({
        code: 'failed-precondition',
      });

      const fakeSimReq = {
        data: { sessionId: 'sess_1', eventType: 'checkout_session.payment.paid' },
      } as unknown as CallableRequest<SimulateWebhookRequest>;

      await expect(simulatePaymongoWebhook.run(fakeSimReq)).rejects.toBeInstanceOf(HttpsError);
    } finally {
      process.env.PAYMONGO_SECRET_KEY = prev ?? '';
    }
  });

  it(
    'handles markNoShowBooking and createPaymentSession partial-to-paid settlement',
    { timeout: 60_000 },
    async () => {
    const created1 = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'NoShow Guest',
          email: 'noshow@example.ph',
          phone: '+639170001111',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-noshow-1',
      },
      frontDeskToken,
    );

    const noShowRes = await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'markNoShowBooking',
      { propertyId: PROP_ID, bookingId: created1.bookingId },
      frontDeskToken,
    );
    expect(noShowRes.status).toBe('no_show');
    expect(noShowRes.releasedNights).toBe(2);

    const created2 = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_102',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Split Pay Guest',
          email: 'split@example.ph',
          phone: '+639170002222',
        },
        source: 'front_desk',
        paidCentavos: 200000,
        idempotencyKey: 'idem-split-1',
      },
      frontDeskToken,
    );

    const session = await invokeCallable<
      CreatePaymentSessionRequest,
      CreatePaymentSessionResponse
    >(
      'createPaymentSession',
      {
        propertyId: PROP_ID,
        targetType: 'booking',
        targetId: created2.bookingId,
        methodHint: 'maya',
        idempotencyKey: 'idem-pay-split-1',
      },
      frontDeskToken,
    );
    expect(session.amountCentavos).toBe(300000);

    await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      {
        sessionId: session.sessionId,
        propertyId: PROP_ID,
        eventType: 'checkout_session.payment.paid',
      },
    );

    const { db } = ensureAdminApp();
    const bookingSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('bookings')
      .doc(created2.bookingId)
      .get();
    expect(bookingSnap.data()?.paymentStatus).toBe('paid');
    expect(bookingSnap.data()?.paidCentavos).toBe(500000);
    expect(bookingSnap.data()?.balanceCentavos).toBe(0);
  });
});
