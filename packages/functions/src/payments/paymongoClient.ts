import crypto from 'node:crypto';
import { assertCentavos, type PaymentMethodHint } from '@hms/domain';
import type {
  CheckoutSessionInput,
  CheckoutSessionOutput,
  ParsedWebhookEvent,
  PaymentGateway,
  RefundInput,
  RefundOutput,
  WebhookSignatureInput,
} from './gateway';

const PAYMONGO_API_BASE = 'https://api.paymongo.com/v1';
const SUPPORTED_PAYMONGO_METHODS = ['qrph', 'gcash', 'paymaya', 'card'] as const;
const MAX_SIGNATURE_AGE_SECONDS = 300;
const FETCH_TIMEOUT_MS = 10_000;
const RETRY_BASE_DELAYS_MS = [100, 250] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Executes fetch with a 10s timeout and bounded retries (up to 2 retries = 3 attempts)
 * for HTTP 429, 5xx, or transient network/timeout errors.
 */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  const maxRetries = RETRY_BASE_DELAYS_MS.length;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!isRetryableStatus(response.status) || attempt === maxRetries) {
        return response;
      }
    } catch (err) {
      if (attempt === maxRetries) {
        throw err;
      }
    }
    const baseDelay = RETRY_BASE_DELAYS_MS[attempt] ?? 250;
    const jitterMs = Math.floor(Math.random() * 50);
    await sleep(baseDelay + jitterMs);
  }
  throw new Error('fetchWithRetry exhausted attempts');
}

function mapMethodOrder(hint: PaymentMethodHint): string[] {
  const mapped = hint === 'maya' ? 'paymaya' : hint;
  if ((SUPPORTED_PAYMONGO_METHODS as readonly string[]).includes(mapped)) {
    return [mapped, ...SUPPORTED_PAYMONGO_METHODS.filter((m) => m !== mapped)];
  }
  return [...SUPPORTED_PAYMONGO_METHODS];
}

function parseSignatureHeader(header: string): {
  t?: string;
  te?: string;
  li?: string;
} {
  const result: { t?: string; te?: string; li?: string } = {};
  for (const part of header.split(',')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (key === 't') result.t = val;
    if (key === 'te') result.te = val;
    if (key === 'li') result.li = val;
  }
  return result;
}

export class PaymongoGateway implements PaymentGateway {
  private readonly getSecretKey: () => string;

  constructor(secretKeyOverride?: string) {
    this.getSecretKey = () => secretKeyOverride ?? process.env.PAYMONGO_SECRET_KEY ?? '';
  }

  async createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSessionOutput> {
    assertCentavos(input.amountCentavos);
    if (input.amountCentavos <= 0) {
      throw new RangeError('Checkout session amountCentavos must be positive');
    }

    const secretKey = this.getSecretKey();
    if (!secretKey) {
      return {
        paymongoSessionId: `cs_dev_${input.sessionId}`,
        checkoutUrl: `/dev/paymongo-simulator/${input.sessionId}`,
      };
    }

    const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
    const appOrigin = process.env.APP_BASE_URL ?? 'http://127.0.0.1:3000';
    const response = await fetchWithRetry(`${PAYMONGO_API_BASE}/checkout_sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        data: {
          attributes: {
            send_email_receipt: false,
            show_description: true,
            show_line_items: true,
            description: input.description,
            line_items: [
              {
                currency: 'PHP',
                amount: input.amountCentavos,
                name: input.description,
                quantity: 1,
              },
            ],
            payment_method_types: mapMethodOrder(input.methodHint),
            metadata: {
              propertyId: input.propertyId,
              sessionId: input.sessionId,
              targetType: input.targetType,
              targetId: input.targetId,
            },
            success_url:
              input.successUrl ?? `${appOrigin}/stay/payment-success?sessionId=${input.sessionId}`,
            cancel_url:
              input.cancelUrl ?? `${appOrigin}/stay/payment-cancelled?sessionId=${input.sessionId}`,
          },
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`PayMongo checkout_sessions API error (${response.status}): ${errorText}`);
    }

    const json = (await response.json()) as {
      data?: { id?: string; attributes?: { checkout_url?: string } };
    };

    const paymongoSessionId = json.data?.id;
    const checkoutUrl = json.data?.attributes?.checkout_url;
    if (!paymongoSessionId || !checkoutUrl) {
      throw new Error('PayMongo response missing checkout session id or checkout_url');
    }

    return { paymongoSessionId, checkoutUrl };
  }

  async createRefund(input: RefundInput): Promise<RefundOutput> {
    assertCentavos(input.amountCentavos);
    if (input.amountCentavos <= 0) {
      throw new RangeError('Refund amountCentavos must be positive');
    }

    const secretKey = this.getSecretKey();
    if (!secretKey) {
      return {
        refundId: input.refundId,
        providerRefundId: `ref_dev_${input.refundId}`,
        status: 'succeeded',
      };
    }

    const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
    const response = await fetchWithRetry(`${PAYMONGO_API_BASE}/refunds`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        data: {
          attributes: {
            amount: input.amountCentavos,
            currency: 'PHP',
            payment_id: input.paymongoPaymentId ?? input.paymongoSessionId,
            reason: 'requested_by_customer',
            metadata: {
              propertyId: input.propertyId,
              refundId: input.refundId,
              sessionId: input.paymentSessionId,
            },
          },
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`PayMongo refunds API error (${response.status}): ${errorText}`);
    }

    const json = (await response.json()) as {
      data?: { id?: string; attributes?: { status?: string } };
    };

    const providerRefundId = json.data?.id;
    if (!providerRefundId) {
      throw new Error('PayMongo response missing refund id');
    }

    const status: RefundOutput['status'] =
      json.data?.attributes?.status === 'succeeded' ? 'succeeded' : 'pending';

    return {
      refundId: input.refundId,
      providerRefundId,
      status,
    };
  }

  verifyWebhookSignature(input: WebhookSignatureInput): boolean {
    if (!input.signatureHeader || !input.webhookSecret) {
      return false;
    }

    const parts = parseSignatureHeader(input.signatureHeader);
    if (!parts.t || !/^\d+$/.test(parts.t)) {
      return false;
    }

    const timestampSec = Number(parts.t);
    const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
    if (Math.abs(nowSec - timestampSec) > MAX_SIGNATURE_AGE_SECONDS) {
      return false;
    }

    const candidateHex = input.secretKey.startsWith('sk_live_') ? parts.li : parts.te;
    if (
      !candidateHex ||
      candidateHex.length === 0 ||
      candidateHex.length % 2 !== 0 ||
      !/^[0-9a-f]+$/i.test(candidateHex)
    ) {
      return false;
    }

    const signedPayload = Buffer.concat([Buffer.from(`${parts.t}.`, 'utf8'), input.rawBody]);
    const expectedDigest = crypto
      .createHmac('sha256', input.webhookSecret)
      .update(signedPayload)
      .digest();
    const providedDigest = Buffer.from(candidateHex, 'hex');

    if (providedDigest.length !== expectedDigest.length) {
      return false;
    }

    return crypto.timingSafeEqual(providedDigest, expectedDigest);
  }

  parseWebhookEvent(rawBody: Buffer): ParsedWebhookEvent {
    const parsed = JSON.parse(rawBody.toString('utf8')) as {
      data?: {
        id?: string;
        attributes?: {
          type?: string;
          data?: {
            id?: string;
            attributes?: {
              checkout_session_id?: string;
              metadata?: Record<string, unknown>;
              payments?: Array<{
                id?: string;
                attributes?: { metadata?: Record<string, unknown> };
              }>;
              payment_intent?: {
                attributes?: {
                  payments?: Array<{
                    id?: string;
                    attributes?: { metadata?: Record<string, unknown> };
                  }>;
                };
              };
            };
          };
        };
      };
    };

    const eventId = parsed.data?.id ?? '';
    const rawType = parsed.data?.attributes?.type ?? '';
    const resource = parsed.data?.attributes?.data;
    const resourceId = resource?.id ?? null;
    const attrs = resource?.attributes;
    const payments =
      (Array.isArray(attrs?.payments) && attrs.payments.length > 0
        ? attrs.payments
        : attrs?.payment_intent?.attributes?.payments) ?? [];
    const firstPaymentId =
      typeof payments[0]?.id === 'string' && payments[0].id.trim().length > 0
        ? payments[0].id
        : null;

    const isPaymentEvent = rawType === 'payment.paid' || rawType === 'payment.failed';
    const providerPaymentId = isPaymentEvent
      ? resourceId && resourceId.startsWith('pay_')
        ? resourceId
        : firstPaymentId
      : firstPaymentId ?? (resourceId && resourceId.startsWith('pay_') ? resourceId : null);

    const providerSessionId = isPaymentEvent
      ? (typeof attrs?.checkout_session_id === 'string' && attrs.checkout_session_id.trim().length > 0
          ? attrs.checkout_session_id
          : null) ?? resourceId
      : resourceId;

    const rawMeta = attrs?.metadata ?? payments[0]?.attributes?.metadata ?? {};

    let eventType: ParsedWebhookEvent['eventType'] = 'unknown';
    if (rawType === 'checkout_session.payment.paid') {
      eventType = 'checkout_session.payment.paid';
    } else if (rawType === 'payment.paid') {
      eventType = 'payment.paid';
    } else if (rawType === 'payment.failed') {
      eventType = 'payment.failed';
    }

    const targetType =
      rawMeta.targetType === 'booking' ||
      rawMeta.targetType === 'hold' ||
      rawMeta.targetType === 'fnb_order' ||
      rawMeta.targetType === 'event_booking' ||
      rawMeta.targetType === 'spa_appointment'
        ? rawMeta.targetType
        : undefined;

    return {
      eventId,
      eventType,
      providerSessionId,
      providerPaymentId,
      metadata: {
        propertyId: typeof rawMeta.propertyId === 'string' ? rawMeta.propertyId : undefined,
        sessionId: typeof rawMeta.sessionId === 'string' ? rawMeta.sessionId : undefined,
        targetType,
        targetId: typeof rawMeta.targetId === 'string' ? rawMeta.targetId : undefined,
      },
    };
  }
}

export const defaultPaymentGateway = new PaymongoGateway();
