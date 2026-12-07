# Phase 5 Implementation Plan — Revenue Calendars, EMSR-b & Deterministic Analytics

**Goal:** Surface `@hms/revenue`'s deterministic Operations Research engines inside `/admin/revenue` for seasonal PHP rate management, Belobaba 1989 EMSR-b fare-class protection, and opt-in Subramanian 1999 analysis.

## Scope & Strict Boundaries
- 100% deterministic Operations Research formulas (`Belobaba 1989`, `Subramanian 1999`, rule-based `resolveNightlyRateCentavos`); zero predictive modeling or generative endpoints.
- `overbookingBuffer` remains `0` by default; opt-in Subramanian parameters require explicit `owner | admin` confirmation.
- All monetary outputs remain safe integer `centavos` (`currency: 'PHP'`) formatted with `tabular-nums`.

## Deliverables
1. **Seasonal PHP Rate Calendar Manager (`/admin/revenue/rates`)**:
   - Server callables `upsertRateCalendarRule` and `deleteRateCalendarRule` (`owner | admin`) validating `startDate <= endDate`, `daysOfWeek`, `priority`, and integer `rateCentavos` or `multiplierBps`.
   - Materialized `availability/{categoryId}_{dateKey}.rateCentavos` recomputation via deterministic `resolveNightlyRateCentavos`.
2. **EMSR-b & Subramanian Deterministic Control Workbench (`/admin/revenue/controls`)**:
   - Interactive workbench computing `emsrbProtectionLevels` and `emsrbBookingLimits` across property fare classes.
   - Opt-in toggle for `subramanianOverbookingLimit` and `subramanianDpBookingPolicy` displaying exact Binomial denied-boarding risk bounds and open/close accept thresholds per period.
3. **Deterministic Operational Analytics (`/admin/revenue/analytics`)**:
   - Occupancy %, ADR (`totalCentavos / soldNights`), and RevPAR (`totalCentavos / physicalRoomNights`) computed deterministically in integer centavos and rendered via TanStack Table v8 with `tabular-nums`.

## Verification Gates
- Vitest deterministic fixtures confirm exact match with analytical Belobaba 1989 and Subramanian 1999 reference values.
- `npm run verify` and `npm run e2e` pass with `0` accessibility violations.
