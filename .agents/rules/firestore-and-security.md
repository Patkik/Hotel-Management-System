# Firestore Security & Transactional Integrity

Protect guest privacy, RBAC isolation, and room inventory consistency:

1. **Staff-Only Room Visualization Firewall:** Guests and unauthenticated clients may read ONLY `properties/{p}/roomCategories` and `properties/{p}/availability`. Deny all reads/writes on `rooms`, `floors`, `roomSchedules`, `bookings`, `holds`, `paymentSessions`, `webhookEvents`, `auditLogs`, and `idempotency`.
2. **Exclusive Rules Ownership:** Only the `firestore-rules-author` subagent edits `firestore.rules` and `tests/rules/firestore.rules.test.ts`.
3. **RBAC & Wildcard Isolation:** Restrict `propertyId: '*'` claims strictly to `owner` and `admin`. `housekeeping` may update only `housekeepingStatus` (`dirty | cleaning | ready`) when not `out_of_order`.
4. **Two-Level Slot Transactions:** Every booking, hold, move, or extend mutation MUST sort all document refs lexicographically by `.path` before `tx.getAll(...)`, validate `idempotency/{key}`, and update `availability` + `roomSchedules` atomically.
5. **Public Stay Firewall:** `getPublicStayByToken` hashes `stayToken` with SHA-256 and strips `roomId`, `roomNumber`, and `floorId`.

Verify with: npm run test:emulator
