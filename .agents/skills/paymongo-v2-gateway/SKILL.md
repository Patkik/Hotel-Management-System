---
name: paymongo-v2-gateway
description: Use when implementing or testing PayMongo API v2 Checkout Sessions, QR Ph links, constant-time HMAC-SHA256 webhooks, or the emulator dev payment simulator in packages/functions or apps/web.
---

# PayMongo API v2 Gateway & Webhook Pipeline

All monetary flows execute in integer `centavos` (`currency: 'PHP'`) through PayMongo API v2 behind the `PaymentGateway` interface.

## Implementation Invariants

1. **Checkout Session Creation (`payments/paymongoClient.ts`)**:
   - Authenticate with `PAYMONGO_SECRET_KEY` (Basic Auth) when configured.
   - Support payment methods `['qrph', 'gcash', 'paymaya', 'card']`.
   - Always attach `metadata: { propertyId, sessionId, targetType, targetId }`.
2. **Webhook Signature Verification (`payments/webhook.ts`)**:
   - Parse `Paymongo-Signature` (`t=<sec>,te=<hex>,li=<hex>`).
   - Reject timestamps older than `300` seconds (`Math.abs(nowSec - Number(t)) > 300`) with HTTP `401`.
   - Select `li` when `PAYMONGO_SECRET_KEY.startsWith('sk_live_')`, else `te`.
   - Compute HMAC-SHA256 over `Buffer.concat([Buffer.from(t + '.'), req.rawBody])`, compare equal byte lengths before `crypto.timingSafeEqual`.
3. **Idempotent Processing & Late-Webhook Safety**:
   - Deduplicate via `webhookEvents/{eventId}` inside the Firestore transaction.
   - If a `paid` webhook arrives after hold expiry (`expired` / `cancelled`), mark the payment session `paid` and log `auditLogs` (`payment.late_after_hold_expiry`, `requiresRefund: true`) without overselling or negative `activeHolds`.
4. **Dev Simulator Guard**:
   - `getDevPaymentSession` and `simulatePaymongoWebhook` are enabled ONLY when `!process.env.PAYMONGO_SECRET_KEY` AND emulator/dev flags are active.

## Verification

Run `npm run test:emulator` to test signature verification, hold conversion, and late-webhook safety.
