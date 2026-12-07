import crypto from 'node:crypto';
import { assertCentavos, type PaymentMethodHint } from '@hms/domain';
import type {
  CheckoutSessionInput,
  CheckoutSessionOutput,
  ParsedWebhookEvent,
  PaymentGateway,
  WebhookSignatureInput,
} from './gateway';

const PAYMONGO_API_BASE = 'https://api.paymongo.com/v1';
const SUPPORTED_PAYMONGO_METHODS = ['qrph', 'gcash', 'paymaya', 'card'] as const;
const MAX_SIGNATURE_AGE_SECONDS = 300;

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
    const response = await fetch(`${PAYMONGO_API_BASE}/checkout_sessions`, {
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
              metadata?: Record<string, unknown>;
            };
          };
        };
      };
    };

    const eventId = parsed.data?.id ?? '';
    const rawType = parsed.data?.attributes?.type ?? '';
    const providerSessionId = parsed.data?.attributes?.data?.id ?? null;
    const rawMeta = parsed.data?.attributes?.data?.attributes?.metadata ?? {};

    let eventType: ParsedWebhookEvent['eventType'] = 'unknown';
    if (rawType === 'checkout_session.payment.paid') {
      eventType = 'checkout_session.payment.paid';
    } else if (rawType === 'payment.paid') {
      eventType = 'payment.paid';
    } else if (rawType === 'payment.failed') {
      eventType = 'payment.failed';
    }

    const targetType =
      rawMeta.targetType === 'booking' || rawMeta.targetType === 'hold'
        ? rawMeta.targetType
        : undefined;

    return {
      eventId,
      eventType,
      providerSessionId,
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
