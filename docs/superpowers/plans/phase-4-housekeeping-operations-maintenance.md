# Phase 4 Implementation Plan — Housekeeping Operations & Maintenance

**Goal:** Expand `/hk` and `/admin/housekeeping` for full Philippine boutique hotel room turnover workflows, housekeeper assignments, and maintenance (`out_of_order`) block scheduling.

## Scope & Strict Boundaries
- Housekeeping staff retain read-only access to `rooms`, `floors`, and `roomSchedules` (zero guest PII) and direct write access solely to `rooms.housekeepingStatus` (`dirty` <-> `cleaning` <-> `ready`) when current status is not `out_of_order`.
- `out_of_order` transitions and maintenance room schedule blocks (`lockType: 'out_of_order'`) require `front_desk | admin | owner` authorization via Cloud Functions.
- Traditional physical room operations only (no hardware telemetry or automated lock integrations).

## Deliverables
1. **Housekeeper Room Assignment & Rush-Arrival Priority**:
   - Server callable `assignHousekeeperRooms` (`front_desk | admin | owner`) updating `rooms/{roomId}.assignedHousekeeperUid` and emitting `auditLogs`.
   - Enhanced `/hk` tabs (`My Rooms`, `Rush Arrivals` sorted by scheduled arrival time, `All Dirty`) with `>= 44x44px` tap targets and optimistic status pills.
2. **Maintenance (`out_of_order`) Schedule Blocks**:
   - Server callable `setRoomMaintenanceBlock` (`front_desk | admin | owner`) atomically setting `rooms.housekeepingStatus = 'out_of_order'`, writing `roomSchedules/{roomId}_{date}` locks (`lockType: 'out_of_order'`), and verifying no overlapping active bookings/holds exist.
   - Server callable `clearRoomMaintenanceBlock` transitioning `out_of_order` back to `dirty` and clearing future `out_of_order` locks.
3. **Housekeeping Turnaround Audit Table**:
   - TanStack Table v8 summary in `/admin/housekeeping` displaying `dirty -> cleaning -> ready` turnaround timestamps using `tabular-nums`.

## Verification Gates
- `npm run test:emulator` verifies `housekeeping` cannot transition into/out of `out_of_order` directly and `setRoomMaintenanceBlock` rejects dates with existing bookings.
- `npm run e2e` verifies `/hk` mobile tap targets and `0` `@axe-core/playwright` violations.
