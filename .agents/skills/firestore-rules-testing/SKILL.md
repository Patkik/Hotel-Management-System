---
name: firestore-rules-testing
description: Use when reviewing Firestore Security Rules boundaries, testing the Staff-Only Room Visualization Firewall, or coordinating changes with the firestore-rules-author subagent.
---

# Firestore Rules & Emulator Testing

All edits to `firestore.rules` and `tests/rules/firestore.rules.test.ts` are exclusively owned by the `firestore-rules-author` subagent. Other milestones verify against those contracts without modifying rules directly.

## Mandatory Security Matrix

1. **Staff-Only Room Visualization Firewall**:
   - Unauthenticated and `role: 'guest'` requests MUST be denied reads and writes on `rooms`, `floors`, `roomSchedules`, `bookings`, `holds`, `paymentSessions`, `webhookEvents`, `auditLogs`, `idempotency`, and `properties/{p}`.
   - Guests/unauthenticated may read ONLY `roomCategories` and `availability`.
2. **Housekeeping Boundaries**:
   - Allowed reads: `properties`, `roomCategories`, `floors`, `rooms`, `roomSchedules` (zero guest PII).
   - Allowed updates on `rooms/{roomId}`: ONLY `housekeepingStatus` (`'dirty' | 'cleaning' | 'ready'`), `housekeepingUpdatedBy == uid`, and `housekeepingUpdatedAt == request.time`, and ONLY when `resource.data.housekeepingStatus != 'out_of_order'`.
   - Denied reads/writes: `bookings`, `holds`, `paymentSessions`, `auditLogs`.
3. **Wildcard Claim Isolation**:
   - `propertyId == '*'` is permitted ONLY for `owner` and `admin`, never `front_desk` or `housekeeping`.
   - Staff with `propertyId: 'prop_other'` are denied access to `prop_demo_manila`.

## Verification

Run `npm run test:emulator` and confirm all rules tests in `tests/rules/firestore.rules.test.ts` pass against `demo-hms`.
