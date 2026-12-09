# Wave A — Food & Beverage Department, Seeded Role Accounts, Notification Transport & Total Revenue Implementation Plan

> **For agentic workers:** Implementing sequentially with strict RED-GREEN-REFACTOR TDD (`superpowers:test-driven-development`), Context7 API verification, and exclusive `firestore-rules-author` delegation for `firestore.rules`.

**Goal:** Deliver a production-grade Food & Beverage department (In-House Café SVG Table POS, Kitchen Display Queue, Breakfast Entitlement Roster, Contactless Room Service on `/stay/[token]`, deterministic `RevPASH` + Kasavana-Smith Menu Engineering, and `TRevPAR`), pre-seeded emulator email/password accounts for all 5 staff roles (`owner`, `admin`, `front_desk`, `housekeeping`, `fnb`), and a pluggable production-ready notification transport in `@hms/functions`.

**Architecture:** Preserves every `AGENTS.md` invariant: acyclic DAG (`@hms/revenue` -> `@hms/domain` -> `@hms/functions` & `@hms/web`), integer PHP centavos (`currency: 'PHP'`), PayMongo API v2 exclusive external payment rail + atomic Guest Folio Room-Charge transfers, pure deterministic OR math, Staff-Only Room Visualization Firewall (guest room-service responses strip `roomId`/`roomNumber`/`floorId`), and least-privilege `fnb` RBAC with dedicated `/fnb` workspace.

**Tech Stack:** TypeScript 5 strict, Zod, Vitest, Cloud Firestore, Firebase Cloud Functions v2 (Node 22), Firebase Auth Admin SDK, Next.js 15 App Router, React 19, Tailwind CSS v4 (OKLCH Hue 212° 60-30-10), TanStack Query v5, Lucide React.

---

## Global Constraints & Load Estimate (ADR-001)

- **Load Profile (Boutique Hotel, 14–50 rooms + 30-seat Café):** ~0.05 avg RPS, ~2–5 peak RPS (breakfast rush 07:00–10:00 PHT), < 50 MB/year Firestore storage growth, < 1 Mbps peak egress. Single Firestore + Cloud Functions modular monolith handles > 100x peak cleanly; no premature microservices.
- **Strict Acyclic Workspace DAG:** `@hms/revenue` has zero workspace/Firebase deps; `@hms/domain` has `zod` only; `@hms/web` never imports `@hms/functions` or `firebase-admin`.
- **Integer Minor Units:** All prices, food costs, order totals, `RevPASH`, and `TRevPAR` use non-negative safe integers in centavos (signed safe integer only for `gopparCentavos` when expenses exceed revenue).
- **Security & Privacy Boundaries:**
  - `fnb` role can read ONLY `properties/{p}`, `fnbMenu`, `fnbTables`, `fnbOrders`, `breakfastRedemptions`; NEVER `rooms`, `floors`, `roomSchedules`, `bookings`, `holds`, `paymentSessions`, `transactions`, `auditLogs`, or `propertyId: '*'`.
  - Guest Room Service on `/stay/[token]` resolves the occupied room strictly server-side via SHA-256 `stayTokenHash` and strips `roomId`, `roomNumber`, and `floorId` from every public response.
  - All mutations enforce deterministic sorted-path `tx.getAll(...)`, `idempotency/{key}` deduplication, locked business-day checks, and append-only `auditLogs`.
- **Revisit Trigger:** Split F&B KDS/POS into dedicated tenant partition only if multi-outlet sustained writes exceed 500 writes/sec or p95 callable latency exceeds 400ms.

## Review Focus (Critical Edge Cases Pinned by Tests)

1. **Charge-to-Room Guard:** Reject Charge-to-Room F&B orders (staff or guest) when booking is not `checked_in`, when business day is locked, or when any menu item is 86'd (`available === false`) or not `roomServiceEligible` (for guest orders).
2. **Double-Redemption Breakfast Guard:** Reject `redeemBreakfastEntitlement` when `redeemedPax + paxToRedeem > entitledPax` or booking is not `checked_in`.
3. **PayMongo F&B Webhook Idempotency:** Replaying `checkout_session.payment.paid` for `targetType: 'fnb_order'` must not duplicate `transactions` ledger credits or double-mark payment status.
4. **Menu Engineering & RevPASH Zero-Division Safety:** Zero seat-hours, zero items sold, or zero physical room nights must return `0` deterministically without `NaN` or `Infinity`.
5. **Least-Privilege `fnb` Firewall:** `fnb` role must be denied reads on `bookings`, `rooms`, `floors`, `paymentSessions`, and wildcard `propertyId: '*'` in Firestore Rules unit tests.

---

## Bite-Sized TDD Tasks

### Task 1: `@hms/revenue` — `RevPASH`, Kasavana-Smith Menu Engineering & `TRevPAR` / `GOPPAR`
- **Files:** Create `packages/revenue/src/fnb.ts`, `packages/revenue/src/fnb.test.ts`; Modify `packages/revenue/src/analytics.ts`, `packages/revenue/src/analytics.test.ts`, `packages/revenue/src/index.ts`.
- **Interfaces Produced:**
  - `computeRevPash(input: RevPashInput): RevPashOutput`
  - `classifyMenuEngineering(items: readonly MenuEngineeringItemInput[]): MenuEngineeringResult`
  - `computeTotalRevenueKpis(input: TotalRevenueKpiInput): TotalRevenueKpiOutput`
- **TDD Steps:** Write failing unit tests covering zero-division, exact centavo CM, 70% popularity rule, tie-breaking, and `TRevPAR`/`GOPPAR` math -> verify RED -> implement pure functions -> verify GREEN -> build `@hms/revenue`.

### Task 2: `@hms/domain` — `fnb` Role, Seeded Accounts Metadata, F&B Contracts, FSM & Receipts
- **Files:** Create `packages/domain/src/fnb.ts`, `packages/domain/src/fnb.test.ts`; Modify `packages/domain/src/constants.ts`, `packages/domain/src/contracts.ts`, `packages/domain/src/schemas.ts`, `packages/domain/src/index.ts`, `packages/domain/src/schemas.test.ts`.
- **Interfaces Produced:**
  - `STAFF_ROLES = ['owner', 'admin', 'front_desk', 'housekeeping', 'fnb'] as const`
  - `SEEDED_DEMO_STAFF_ACCOUNTS`, `EMULATOR_DEMO_PASSWORD`
  - `transitionFnbOrder`, `computeFnbOrderTotalCentavos`, `buildFnbOrderReceipt`
  - Firestore docs & callable DTOs/Zod schemas for `FnbMenuItemDoc`, `FnbTableDoc`, `FnbOrderDoc`, `BreakfastRedemptionDoc`, `CreateFnbOrderSchema`, `CreatePublicRoomServiceOrderSchema`, `AdvanceFnbOrderStatusSchema`, `UpsertFnbMenuItemSchema`, `RedeemBreakfastEntitlementSchema`, `ListCheckedInRoomChargesSchema`, `GetFnbAnalyticsSchema`.
- **TDD Steps:** Write failing FSM, receipt, and Zod schema tests -> verify RED -> implement -> verify GREEN -> build `@hms/domain`.

### Task 3: `firestore.rules` & Rules Tests (via `firestore-rules-author`)
- **Files:** Delegate exclusively to `firestore-rules-author` subagent to update `firestore.rules` and `tests/rules/firestore.rules.test.ts`.
- **Rules Invariants:** Add `'fnb'` to `hasStaffRole()`, allow public read ONLY on `fnbMenu`, allow `owner|admin|front_desk|fnb` read-only on `fnbTables`, `fnbOrders`, `breakfastRedemptions`, deny all client writes, deny `fnb` reads on `rooms`/`floors`/`roomSchedules`/`bookings`/`paymentSessions`/`auditLogs` and wildcard `propertyId: '*'`.

### Task 4: `@hms/functions` — F&B Callables, PayMongo `fnb_order` Webhook, Seeded Auth Accounts, Pluggable Outbox Transport & `TRevPAR`
- **Files:** Create `packages/functions/src/fnb/operations.ts`, `packages/functions/test/fnb-and-seeded-accounts.test.ts`; Modify `packages/functions/src/admin/seed.ts`, `packages/functions/src/payments/webhook.ts`, `packages/functions/src/payments/sessions.ts`, `packages/functions/src/notifications/outbox.ts`, `packages/functions/src/revenue/controls.ts`, `packages/functions/src/index.ts`.
- **TDD Steps:** Write failing emulator tests for seeded email/password auth logins across all 5 roles, F&B Charge-to-Room atomic folio posting, PayMongo `fnb_order` webhook settlement, contactless `/stay/[token]` Room Service with zero room-number leak, KDS transitions, breakfast double-redemption rejection, `RevPASH`/Menu Engineering, and `TRevPAR` analytics -> verify RED -> implement -> verify GREEN -> build `@hms/functions`.

### Task 5: `@hms/web` — Login Demo Credentials, `/fnb` & `/admin/fnb` Café POS / KDS / Breakfast Roster / Menu Yield, `/stay/[token]` Room Service & `/admin/revenue` TRevPAR
- **Files:** Create `apps/web/src/components/fnb/FnbWorkspaceClient.tsx`, `apps/web/src/components/fnb/FnbWorkspaceClient.test.tsx`, `apps/web/src/app/fnb/page.tsx`, `apps/web/src/app/admin/fnb/page.tsx`; Modify `apps/web/src/lib/callables.ts`, `apps/web/src/hooks/usePropertyLive.ts`, `apps/web/src/components/shell/StaffShell.tsx`, `apps/web/src/app/login/page.tsx`, `apps/web/src/app/stay/[token]/page.tsx`, `apps/web/src/components/revenue/RevenueAdminClient.tsx`, `apps/web/src/app/dev/paymongo-simulator/[sessionId]/page.tsx`.
- **TDD Steps:** Write failing Vitest component tests for `FnbWorkspaceClient` (table selection, Charge-to-Room, KDS advance, 86 toggle, RevPASH/Menu Engineering badges) -> verify RED -> implement accessible 60-30-10 OKLCH UI -> verify GREEN.

### Task 6: Full Verification Gate
- Run `npm run verify` (check:agent, lint, unit tests, all 4 workspace builds + typecheck) AND `npm run test:emulator` (Firestore Rules + all Cloud Functions emulator integration tests).
