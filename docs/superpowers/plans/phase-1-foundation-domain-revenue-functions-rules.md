# Phase 1 Implementation Plan — Foundation, Domain, Revenue, Functions & Security Rules

**Goal:** Deliver `@hms/domain`, `@hms/revenue`, `@hms/functions` (PayMongo API v2 + two-level Firestore slot transactions + RBAC), and `firestore.rules` with full unit and Firebase Emulator test coverage.

## Scope & Strict Boundaries
- Pure TypeScript 5 strict packages (`@hms/domain`, `@hms/revenue`) with zero Firebase dependencies and compiled `dist/` outputs.
- Integer `centavos` (`currency: 'PHP'`) for all monetary values; PayMongo API v2 behind `PaymentGateway`.
- Deterministic OR formulas only (`Belobaba 1989` EMSR-b, opt-in `Subramanian 1999`, seasonal PHP rate calendars, `overbookingBuffer = 0` default).
- Exclusive authoring of `firestore.rules` and `tests/rules/firestore.rules.test.ts` by `firestore-rules-author`.

## Deliverables
1. **`@hms/domain` (`packages/domain/src/`)**:
   - `constants.ts` (`DEFAULT_PROPERTY_ID = 'prop_demo_manila'`).
   - `money.ts` (`assertCentavos`, `quoteTotalCentavos`, `formatPhpFromCentavos`, `sumCentavos`).
   - `stay.ts` (`nightsOf` UTC arithmetic capped at 30 nights, `dateRangesOverlap`, `addDays`).
   - `inventory.ts` (`availabilityDocId`, `roomScheduleDocId`, `canSellCategoryNight`).
   - `bookingStatus.ts` (strict finite-state transition table + `InvalidTransitionError`).
   - `frontDesk.ts` (`deriveBoardStatus`, `deriveFrontDeskKpis`, `buildTapeChartLayout`, `generateConfirmationCode`).
   - `schemas.ts` & `contracts.ts` (Zod schemas and shared callable DTOs).
2. **`@hms/revenue` (`packages/revenue/src/`)**:
   - `emsrb.ts` (Acklam `normalInv`, `emsrbProtectionLevels`, `emsrbBookingLimits`).
   - `subramanian.ts` (`subramanianOverbookingLimit`, `subramanianDpBookingPolicy` with `optIn = false` default).
   - `rateCalendar.ts` (`resolveNightlyRateCentavos`) & `inventoryGuard.ts` (`computeEffectiveSellLimit`).
3. **`firestore.rules` & `tests/rules/firestore.rules.test.ts`**:
   - Staff-Only Room Visualization Firewall: guests/unauthenticated read `roomCategories` and `availability` only; denied `rooms`, `floors`, `roomSchedules`, `bookings`, `holds`, `paymentSessions`.
   - RBAC custom claims matrix (`owner`, `admin`, `front_desk`, `housekeeping`) and wildcard `propertyId: '*'` restriction to `owner | admin`.
4. **`@hms/functions` (`packages/functions/src/`)**:
   - `transactions/slotLock.ts` (lexicographically ordered `tx.getAll`, `idempotency/{key}`, atomic `availability` + `roomSchedules`).
   - `payments/gateway.ts`, `payments/paymongoClient.ts`, `payments/webhook.ts` (`crypto.timingSafeEqual` HMAC-SHA256, late-webhook safe audit logging, emulator-guarded `getDevPaymentSession` + `simulatePaymongoWebhook`).
   - Lifecycle callables: `createBooking`, `checkInBooking`, `checkOutBooking`, `cancelBooking`, `markNoShowBooking`, `moveRoom`, `extendStay`, `createHold`, `cancelHold`, `expireHolds`, `expireHoldsNow`, `createPaymentSession`, `getPublicStayByToken`, `createPublicStayPaymentSession`, `saveFloorPlan`, `setStaffRole`, `devSetEmulatorRole`, `seedDemoProperty`.

## Verification Gates
- `npm run verify` exits `0` (`check:agent`, `lint`, `typecheck`, `test`, `build`).
- `npm run test:emulator` exits `0` against Firebase Emulator Suite (`demo-hms`).
