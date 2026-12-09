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

describe('PaymongoGateway pure unit checks', () => {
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

  it('extracts pay_ payment id in parseWebhookEvent and uses payment_id in createRefund', async () => {
    const gw = new PaymongoGateway('sk_test_mocked');
    const checkoutPaidRaw = Buffer.from(
      JSON.stringify({
        data: {
          id: 'evt_cs_paid_1',
          attributes: {
            type: 'checkout_session.payment.paid',
            data: {
              id: 'cs_live_123',
              attributes: {
                metadata: { propertyId: PROP_ID, sessionId: 'sess_1' },
                payments: [{ id: 'pay_live_999' }],
              },
            },
          },
        },
      }),
      'utf8',
    );
    const parsedCs = gw.parseWebhookEvent(checkoutPaidRaw);
    expect(parsedCs.providerSessionId).toBe('cs_live_123');
    expect(parsedCs.providerPaymentId).toBe('pay_live_999');

    const paymentPaidRaw = Buffer.from(
      JSON.stringify({
        data: {
          id: 'evt_pay_paid_1',
          attributes: {
            type: 'payment.paid',
            data: {
              id: 'pay_direct_555',
              attributes: {
                checkout_session_id: 'cs_live_456',
                metadata: { propertyId: PROP_ID, sessionId: 'sess_2' },
              },
            },
          },
        },
      }),
      'utf8',
    );
    const parsedPay = gw.parseWebhookEvent(paymentPaidRaw);
    expect(parsedPay.providerPaymentId).toBe('pay_direct_555');
    expect(parsedPay.providerSessionId).toBe('cs_live_456');

    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: { id: 'ref_live_1', attributes: { status: 'succeeded' } },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const res = await gw.createRefund({
        propertyId: PROP_ID,
        refundId: 'refund_1',
        paymentSessionId: 'sess_1',
        paymongoSessionId: 'cs_live_123',
        paymongoPaymentId: 'pay_live_999',
        amountCentavos: 100000,
        currency: 'PHP',
        reason: 'Guest cancelled',
      });
      expect(res.providerRefundId).toBe('ref_live_1');
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      const sentBody = JSON.parse(String(init.body)) as {
        data: { attributes: { payment_id: string } };
      };
      expect(sentBody.data.attributes.payment_id).toBe('pay_live_999');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});

describe('Edge-case booking/payment flows (emulator)', () => {
  let frontDeskToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_edge', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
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
    },
  );

  it('does not overwrite a paid session when a late payment.failed webhook arrives', async () => {
    const { db } = ensureAdminApp();
    await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('bookings')
      .doc('bk_paid_fail')
      .set({
        id: 'bk_paid_fail',
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        status: 'confirmed',
        paymentStatus: 'paid',
        totalCentavos: 250000,
        paidCentavos: 250000,
        balanceCentavos: 0,
        refundedCentavos: 0,
      });
    await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('paymentSessions')
      .doc('sess_paid_fail')
      .set({
        id: 'sess_paid_fail',
        propertyId: PROP_ID,
        targetType: 'booking',
        targetId: 'bk_paid_fail',
        provider: 'paymongo',
        paymongoSessionId: 'cs_dev_sess_paid_fail',
        paymongoPaymentId: 'pay_dev_sess_paid_fail',
        methodHint: 'qrph',
        amountCentavos: 250000,
        refundedCentavos: 0,
        currency: 'PHP',
        status: 'paid',
        checkoutUrl: '/dev/paymongo-simulator/sess_paid_fail',
        idempotencyKey: 'idem_paid_fail',
        paidAt: null,
        createdAt: null,
        updatedAt: null,
      });

    const outcome = await simulatePaymongoWebhook.run({
      data: {
        propertyId: PROP_ID,
        sessionId: 'sess_paid_fail',
        eventType: 'payment.failed',
      },
      auth: undefined,
    } as unknown as CallableRequest<SimulateWebhookRequest>);
    expect(outcome.status).toBe('paid');

    const snap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('paymentSessions')
      .doc('sess_paid_fail')
      .get();
    expect(snap.data()?.status).toBe('paid');
  });
});
