---
name: firestore-transactions
description: Use when implementing or auditing two-level Firestore slot-locking transactions, idempotency deduplication, hold expiry, room moves, or floor-plan sync in packages/functions.
---

# Two-Level Firestore Slot Transactions

Every inventory-mutating operation in `@hms/functions` MUST enforce atomic consistency between category-level `availability` and room-level `roomSchedules`.

## Transaction Protocol (`transactions/slotLock.ts`)

1. **Compute Date Keys**: Expand `[checkIn, checkOut)` via `nightsOf(checkIn, checkOut)` from `@hms/domain`.
2. **Gather All Refs Before Reading**:
   - `idempotency/{key}`
   - `properties/{propertyId}` and `roomCategories/{categoryId}`
   - Every `availability/{categoryId}_{dateKey}` ref
   - When `roomId !== null`, `rooms/{roomId}` and every `roomSchedules/{roomId}_{dateKey}` ref
   - Target `bookings/{bookingId}` or `holds/{holdId}` ref
3. **Deterministic Lock Ordering**: Sort all read refs lexicographically by `.path` before calling `tx.getAll(...sortedRefs)` to eliminate AB-BA contention deadlocks.
4. **Enforce Invariants Before Writing**:
   - If `idempotency/{key}` exists, return stored result immediately without mutating inventory.
   - Verify `canSellCategoryNight` (`sold + activeHolds + 1 <= physicalRooms + overbookingBuffer`).
   - Verify `!scheduleSnap.exists` for every night and `room.housekeepingStatus !== 'out_of_order'`.
5. **Atomic Writes**: Update `availability`, write/delete `roomSchedules`, write `bookings`/`holds`, persist `idempotency/{key}`, and append `auditLogs`.

## Verification

Run `npm run test:emulator` to validate concurrency, idempotency, early check-out release, and hold expiry against Firebase Emulators.
