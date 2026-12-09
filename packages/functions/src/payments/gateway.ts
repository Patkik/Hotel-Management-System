import type { CURRENCY, PaymentMethodHint, PaymentTargetType } from '@hms/domain';

export interface CheckoutSessionInput {
  propertyId: string;
  sessionId: string;
  targetType: PaymentTargetType;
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

export interface RefundInput {
  propertyId: string;
  refundId: string;
  paymentSessionId: string;
  paymongoSessionId: string;
  paymongoPaymentId?: string | null;
  amountCentavos: number;
  currency: typeof CURRENCY;
  reason: string;
}

export interface RefundOutput {
  refundId: string;
  providerRefundId: string;
  status: 'succeeded' | 'pending';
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
  providerPaymentId?: string | null;
  metadata: {
    propertyId?: string;
    sessionId?: string;
    targetType?: PaymentTargetType;
    targetId?: string;
  };
}

export interface PaymentGateway {
  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSessionOutput>;
  createRefund(input: RefundInput): Promise<RefundOutput>;
  verifyWebhookSignature(input: WebhookSignatureInput): boolean;
  parseWebhookEvent(rawBody: Buffer): ParsedWebhookEvent;
}
