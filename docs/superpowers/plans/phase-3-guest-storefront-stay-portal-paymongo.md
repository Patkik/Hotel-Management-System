# Phase 3 Implementation Plan — Guest Storefront & Self-Service Stay Portal

**Goal:** Deliver the public Philippine hotel booking storefront and enhance the `/stay/[token]` guest self-service portal while preserving the Staff-Only Room Visualization Firewall.

## Scope & Strict Boundaries
- Guest storefront queries ONLY `roomCategories` and `availability` (never `rooms`, `floors`, or `roomSchedules`).
- Flat PHP pricing in integer `centavos` via `resolveNightlyRateCentavos`; zero statutory tax or discount calculators.
- All online deposits and balance settlements execute via PayMongo API v2 Checkout / QR Ph sessions.

## Deliverables
1. **Public Availability Search & Category Storefront (`/book`)**:
   - Date range picker (`1..30` nights, UTC-safe `nightsOf`), guest count filter, live category availability count (`physicalRooms + overbookingBuffer - sold - activeHolds`), and nightly PHP breakdown.
   - Placement preference selection (`quiet`, `near_elevator`, `ground_floor`, `street_side`) stored as `placementPreference` without revealing physical room numbers.
2. **Direct Checkout & PayMongo Redirect Flow**:
   - Server callable `createPublicBookingCheckout` reserving inventory as `pending_payment` (`sold + 1`), creating a PayMongo API v2 Checkout Session (`qrph`, `gcash`, `paymaya`, `card`), and redirecting to PayMongo (or `/dev/paymongo-simulator/[sessionId]` in emulator mode).
   - Confirmation landing state displaying 6-char Crockford Base32 `confirmationCode` and `/stay/[token]` bookmark link.
3. **Enhanced Guest Stay Portal (`/stay/[token]`)**:
   - Live payment ledger in `₱` (`tabular-nums`), remaining balance payment button (`createPublicStayPaymentSession`), check-in/out policy details, and instant cancellation request for eligible `pending_payment`/`confirmed` bookings.

## Verification Gates
- `tests/rules/firestore.rules.test.ts` confirms public storefront queries pass without reading staff-only collections.
- Playwright E2E verifies end-to-end guest booking + PayMongo payment confirmation + `/stay/[token]` balance settlement with 0 `@axe-core/playwright` serious/critical violations.
