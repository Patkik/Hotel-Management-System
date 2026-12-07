# Phase 6 Implementation Plan — Hardening, Observability & Production Launch

**Goal:** Harden security, structured observability, Firestore operational lifecycle, and PayMongo API v2 production cutover for live Philippine boutique hotel deployment.

## Scope & Strict Boundaries
- Zero sensitive fields (`PAYMONGO_SECRET_KEY`, `PAYMONGO_WEBHOOK_SECRET`, `stayToken`, raw PII, `Authorization` headers) in Cloud Logging or Firestore audit records.
- Emulator/dev simulator endpoints (`getDevPaymentSession`, `simulatePaymongoWebhook`, `devSetEmulatorRole`) strictly disabled in production (`PAYMONGO_SECRET_KEY` set and emulator env vars absent).
- Strictly PayMongo API v2 live keys (`sk_live_...` + `li=` signature verification) in production.

## Deliverables
1. **Structured Observability & SLO Alerting**:
   - Correlation-ID structured JSON logging across all `@hms/functions` callables and `paymongoWebhook`.
   - Cloud Monitoring SLO alerts for webhook `5xx` errors, transaction contention retries, and `payment.late_after_hold_expiry` audit events.
2. **Firestore Lifecycle, Backups & Index Audit**:
   - Scheduled Firestore export backups, `idempotency` and `webhookEvents` retention cleanup policies, and index coverage verification against `firestore.indexes.json`.
   - Production `firestore.rules` deployment verification confirming the Staff-Only Room Visualization Firewall.
3. **PayMongo v2 Production Cutover & Rollback Runbook**:
   - Secret Manager wiring for `PAYMONGO_SECRET_KEY` and `PAYMONGO_WEBHOOK_SECRET`, `li=` HMAC-SHA256 signature verification test against PayMongo test-to-live webhook checklist, and staged App Hosting deployment with instant rollback tag.

## Verification Gates
- Full `npm run verify`, `npm run test:emulator`, and `npm run e2e` suites pass on the release candidate.
- Security audit confirms zero plaintext secrets, zero unauthenticated dev endpoints in production config, and zero serious/critical WCAG 2.2 violations.
