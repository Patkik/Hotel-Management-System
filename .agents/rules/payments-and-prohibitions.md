# Payments & Domain Scope Boundaries

Keep all pricing, payment flows, and system scope strictly deterministic and compliant:

1. **Integer Centavos Only:** Store and calculate every monetary value (`baseRateCentavos`, `rateCentavos`, `totalCentavos`, `paidCentavos`, `balanceCentavos`, `amountCentavos`) as a safe non-negative integer in minor units (`currency: 'PHP'`). Never use floating-point arithmetic on money.
2. **PayMongo API v2 Exclusive Gateway:** Route all checkout sessions, Messenger/Viber hold links, `/stay/[token]` balance links, and counter QR Ph / GCash / Maya / Card payments strictly through `PaymentGateway`.
3. **Constant-Time Webhook Security:** Verify `Paymongo-Signature` replay window (`<= 300s`) and HMAC-SHA256 using `crypto.timingSafeEqual` over `${t}.${rawBody}`.
4. **Strict Boundaries:** Keep flat PHP pricing without statutory tax/discount calculators, use PayMongo v2 APIs without manual receipt uploads or offline tender ledgers, use deterministic math without predictive/generative endpoints, and keep physical room workflows without hardware lock integrations.

Verify with: npm run verify
