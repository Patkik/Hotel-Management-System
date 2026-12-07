# Deterministic Revenue & Inventory Math

All pricing, protection levels, and capacity guards in `@hms/revenue` MUST remain 100% pure and deterministic:

1. **Belobaba 1989 EMSR-b:** Compute nested protection levels and booking limits via Acklam `normalInv`, deterministic class sorting (`fareCentavos` desc, `id` asc), and exact EMSR-b aggregation.
2. **Opt-In Subramanian 1999:** Default `optIn = false` MUST return `capacity` (`overbookingBuffer = 0`). Only when explicitly opted in may `subramanianOverbookingLimit` and `subramanianDpBookingPolicy` compute Binomial/DP limits.
3. **Default Zero Overbooking:** `computeEffectiveSellLimit` defaults `overbookingBuffer = 0`, enforcing `sold + activeHolds <= availablePhysicalRooms`.
4. **Seasonal PHP Rate Calendars:** `resolveNightlyRateCentavos` filters by inclusive date range and UTC weekday (`getUTCDay()`), breaks ties by `priority` desc then `id` asc, and returns integer centavos.

Verify with: npx vitest run packages/revenue
