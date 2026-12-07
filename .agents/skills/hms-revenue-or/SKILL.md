---
name: hms-revenue-or
description: Use when implementing or verifying deterministic Operations Research pricing, EMSR-b protection levels, Subramanian overbooking/DP policies, seasonal PHP rate calendars, or sell-limit guards in packages/revenue.
---

# HMS Deterministic Revenue OR (`@hms/revenue`)

Keep `@hms/revenue` 100% pure TypeScript 5 with zero Firebase imports and zero randomness or predictive models.

## Required Algorithms

1. **Belobaba 1989 EMSR-b (`emsrb.ts`)**:
   - Implement Acklam rational approximation `normalInv(p, mean, sd)` throwing `RangeError` for `p <= 0 || p >= 1 || sd <= 0`.
   - Sort fare classes descending by `fareCentavos` (tie-break ascending by `id`).
   - Aggregate nested mean, standard deviation, and weighted average fare to compute `emsrbProtectionLevels` and `emsrbBookingLimits`.
2. **Opt-In Subramanian 1999 (`subramanian.ts`)**:
   - `subramanianOverbookingLimit`: return `capacity` (`overbookingBuffer = 0`) whenever `!optIn || showProbability === 1`. When opted in, compute exact Binomial tail via log-space Lanczos `lgamma` capped at `2 * capacity`.
   - `subramanianDpBookingPolicy`: validate `sum(arrivalProb) <= 1` and run deterministic finite-horizon DP returning integer centavo `valueTableCentavos`, `acceptThresholdsCentavos`, and `isClassOpen`.
3. **Seasonal PHP Rate Calendars (`rateCalendar.ts`)**:
   - `resolveNightlyRateCentavos`: filter rules by `startDate <= dateKey <= endDate` and UTC weekday (`getUTCDay()`), pick highest `priority` (tie-break `id` asc), apply `rateCentavos` or `Math.round((baseRateCentavos * multiplierBps) / 10000)`.
4. **Inventory Guard (`inventoryGuard.ts`)**:
   - `computeEffectiveSellLimit`: default `overbookingBuffer = 0` so `sold + activeHolds <= availablePhysicalRooms`.

## Verification

Run `npm run build --workspace=@hms/revenue && npx vitest run packages/revenue`.
