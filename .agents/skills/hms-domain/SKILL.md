---
name: hms-domain
description: Use when implementing or modifying shared domain models, PHP centavo money helpers, UTC stay date math, booking state transitions, front-desk selectors, or Zod contracts in packages/domain.
---

# HMS Domain (`@hms/domain`)

Keep `@hms/domain` pure TypeScript 5 + `zod` with zero Firebase SDK imports. Emit compiled `dist/*.js` and `dist/*.d.ts` before building downstream workspaces.

## Required Modules & Invariants

1. **Constants (`constants.ts`)**: Export `DEFAULT_PROPERTY_ID = 'prop_demo_manila'` and `STAFF_ROLES = ['owner', 'admin', 'front_desk', 'housekeeping'] as const`.
2. **Integer Money (`money.ts`)**:
   - `assertCentavos(n)`: throw `RangeError` unless `Number.isSafeInteger(n) && n >= 0`.
   - `quoteTotalCentavos(nightlyRateCentavos, nights)` and `sumCentavos(values)`: operate strictly on validated integers.
   - `formatPhpFromCentavos(centavos)`: format as PHP (e.g., `₱3,500.00`).
3. **UTC Stay Arithmetic (`stay.ts`)**:
   - Parse `YYYY-MM-DD` strictly in UTC (`Date.UTC`) so DST transitions never shift nights.
   - `nightsOf(checkIn, checkOut)`: require `checkOut > checkIn` and `1 <= nights <= 30`; throw `RangeError` otherwise.
4. **Booking Lifecycle (`bookingStatus.ts`)**:
   - Enforce finite-state transitions via `transitionBooking(from, event)` and throw `InvalidTransitionError` on illegal jumps (including cancelling `checked_in` or mutating terminal states).
5. **Front-Desk Selectors & Contracts (`frontDesk.ts`, `schemas.ts`, `contracts.ts`)**:
   - `deriveBoardStatus`: prioritize `out_of_order` > `occupied` > `arriving` > `dirty` > `vacant_ready`.
   - `generateConfirmationCode`: 6-char Crockford Base32.
   - Export all callable Request/Response DTOs in `contracts.ts` so `@hms/functions` and `@hms/web` stay aligned.

## Verification

Run `npm run typecheck --workspace=@hms/domain && npx vitest run packages/domain`.
