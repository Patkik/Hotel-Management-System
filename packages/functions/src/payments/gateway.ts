import type { CURRENCY, PaymentMethodHint } from '@hms/domain';

export interface CheckoutSessionInput {
  propertyId: string;
  sessionId: string;
  targetType: 'booking' | 'hold';
  targetId: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
  methodHint: PaymentMethodHint;
  description: string;
  successUrl?: string;
  cancelUrl?: string;
}

export interface CheckoutSessionOutput {
  paymongoSessionId: string;
  checkoutUrl: string;
}

export interface WebhookSignatureInput {
  signatureHeader: string;
  rawBody: Buffer;
  webhookSecret: string;
  secretKey: string;
  nowMs?: number;
}

export interface ParsedWebhookEvent {
  eventId: string;
  eventType: 'checkout_session.payment.paid' | 'payment.paid' | 'payment.failed' | 'unknown';
  providerSessionId: string | null;
  metadata: {
    propertyId?: string;
    sessionId?: string;
    targetType?: 'booking' | 'hold';
    targetId?: string;
  };
}

export interface PaymentGateway {
  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSessionOutput>;
  verifyWebhookSignature(input: WebhookSignatureInput): boolean;
  parseWebhookEvent(rawBody: Buffer): ParsedWebhookEvent;
}
