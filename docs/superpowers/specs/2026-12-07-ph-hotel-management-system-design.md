# Philippine Boutique Hotel Management System — Master Design Specification

**Date:** 2026-12-07  
**Status:** Canonical Architecture & Design Specification  
**Target Property Profile:** Independent & Boutique Philippine Hotels (Demo Property: `prop_demo_manila` — *Casa Mabini Boutique Hotel*, 3 floors, 14 physical rooms)  
**Primary Runtime Stack:** Cloud Firestore (Native Mode), Firebase Cloud Functions v2 (Node 22 / TypeScript 5 strict), PayMongo API v2, Next.js 15 App Router, Tailwind CSS v4, shadcn/ui, dnd-kit, TanStack Query, TanStack Table v8, Zustand, Lucide

---

## 1. Product Vision & Scope Boundaries

This system provides a deterministic, staff-only floor-plan and room-visualization Hotel Management System tailored for Philippine boutique hotels. Staff operate a live, calm, visual front-desk command center backed by strongly consistent Firestore transactions, deterministic revenue math, and PayMongo API v2 payment workflows.

### Strict Architectural Boundaries (Out of Scope by Design)
1. **Deterministic Logic Only:** All pricing, protection levels, and capacity guards use pure deterministic Operations Research (OR) formulas. No predictive modeling, generative endpoints, or automated chat assistants exist anywhere in the codebase.
2. **Traditional Room Operations Only:** Room readiness and key handoff follow physical front-desk workflows; no smart locks, BLE/NFC key encoders, or hardware telemetry integrations are included.
3. **Flat PHP Pricing in Integer Centavos:** Every room rate, hold deposit, booking total, and balance is stored and computed as a safe non-negative integer in minor units (`centavos`, `₱1.00 = 100` centavos, `currency: 'PHP'`). No statutory tax or discount calculators are included; property rates are flat PHP amounts.
4. **PayMongo API v2 Exclusive Payment Rail:** All online bookings, Messenger/Viber hold payment links, guest stay balance links, and counter QR Ph / GCash / Maya / Card settlements execute strictly through PayMongo API v2 behind `@hms/functions`'s `PaymentGateway` interface. No manual receipt image uploads or offline tender/drawer ledgers exist.

---

## 2. Monorepo Architecture & Acyclic Dependency DAG

The repository uses npm workspaces (`packages/*`, `apps/*`) with strict unidirectional dependencies:

- **`@hms/revenue` (`packages/revenue`)**: Pure TypeScript 5 deterministic OR math (`emsrb.ts`, `subramanian.ts`, `rateCalendar.ts`, `inventoryGuard.ts`). Zero Firebase dependencies. Emits `dist/*.js` and `dist/*.d.ts`.
- **`@hms/domain` (`packages/domain`)**: Pure TypeScript 5 + `zod` shared contracts (`constants.ts`, `money.ts`, `stay.ts`, `inventory.ts`, `bookingStatus.ts`, `frontDesk.ts`, `schemas.ts`, `contracts.ts`). Zero Firebase dependencies. Emits `dist/*.js` and `dist/*.d.ts`.
- **`@hms/functions` (`packages/functions`)**: Firebase Cloud Functions v2 (`engines.node: "22"`), `firebase-admin`, `firebase-functions`, `@hms/domain`, `@hms/revenue`. Hosts transactional booking/hold mutations, PayMongo v2 gateway + webhook, floor-plan sync, and RBAC helpers.
- **`@hms/web` (`apps/web`)**: Next.js 15 App Router, React 19, Tailwind CSS v4, shadcn/ui, dnd-kit, TanStack Query, TanStack Table v8, Zustand, Lucide, modular `firebase` client SDK, and `@hms/domain`.

---

## 3. Security Model & Staff-Only Room Visualization Firewall

### 3.1 Firebase Auth Custom Claims & RBAC
Staff identities carry custom claims `{ role: StaffRole, propertyId: string }` where `StaffRole` is `'owner' | 'admin' | 'front_desk' | 'housekeeping'`.

- **`owner` & `admin`**: Full operational access within their assigned `propertyId` (or multi-property `propertyId: '*'` strictly restricted to `owner | admin`). Authorized for `saveFloorPlan`, `setStaffRole` (`owner` can assign any role; `admin` can assign `admin | front_desk | housekeeping`), rate calendars, and audit logs.
- **`front_desk`**: Read access to operational collections (`properties`, `roomCategories`, `availability`, `floors`, `rooms`, `roomSchedules`, `bookings`, `holds`, `paymentSessions`, `rateCalendars`). Writes operational mutations via Cloud Functions; may update `rooms.housekeepingStatus` directly (including `'out_of_order'`) while structural room fields (`roomNumber`, `floorId`, `floorNumber`, `categoryId`) remain immutable to client writes.
- **`housekeeping`**: Read access to `properties`, `roomCategories`, `floors`, `rooms`, and `roomSchedules` (which contain zero guest PII). Allowed direct client updates on `rooms/{roomId}` strictly for `housekeepingStatus` (`'dirty' | 'cleaning' | 'ready'` only, and never when current status is `'out_of_order'`), `housekeepingUpdatedBy == request.auth.uid`, and `housekeepingUpdatedAt == request.time`. Denied all reads/writes on `bookings`, `holds`, `paymentSessions`, `webhookEvents`, `auditLogs`, and `idempotency`.

### 3.2 Staff-Only Room Visualization Firewall
Guests and unauthenticated users (`request.auth == null` or non-staff role):
- **Denied** all reads and writes on `rooms`, `floors`, `roomSchedules`, `bookings`, `holds`, `paymentSessions`, `webhookEvents`, `auditLogs`, `idempotency`, and `properties/{propertyId}`.
- **Allowed (read-only)** strictly on `properties/{propertyId}/roomCategories/{categoryId}` and `properties/{propertyId}/availability/{categoryDateKey}`.
- Guest stay portal (`/stay/[token]`) and balance payments execute strictly via Cloud Functions (`getPublicStayByToken`, `createPublicStayPaymentSession`) using SHA-256 hashed tokens and explicitly stripping `roomId`, `roomNumber`, and `floorId`.

---

## 4. Cloud Firestore Data Model (`properties/{propertyId}/...`)

1. **`properties/{propertyId}`**: Property metadata, `timezone: 'Asia/Manila'`, `currency: 'PHP'`, `businessDate` (`YYYY-MM-DD`), `overbookingBuffer` (int `>= 0`, default `0`), `useSubramanianDp` (boolean, default `false`), check-in/out times.
2. **`roomCategories/{categoryId}`**: Category metadata, `maxGuests`, `baseRateCentavos` (int), `physicalRoomCount` (int), `amenities`, `sortOrder`.
3. **`availability/{categoryId}_{dateKey}`**: Category-night inventory (`physicalRooms`, `overbookingBuffer`, `sold`, `activeHolds`, `rateCentavos`). Enforces `sold + activeHolds <= physicalRooms + overbookingBuffer`.
4. **`floors/{floorId}` (Staff-Only)**: Floor geometry (`gridWidth`, `gridHeight`, `gridSize: 20`), `rooms: FloorRoomBox[]`, `elements: FloorElement[]` (`stairs`, `elevator`, `hallway`, `connecting_door`, `lobby`), and placement tags (`ground_floor`, `near_elevator`, `quiet`, `street_side`).
5. **`rooms/{roomId}` (Staff-Only)**: Physical room record (`roomNumber`, `floorId`, `floorNumber`, `categoryId`, `housekeepingStatus`, `placementTags`, `assignedHousekeeperUid`, `housekeepingUpdatedBy`, `housekeepingUpdatedAt`, `notes`).
6. **`roomSchedules/{roomId}_{dateKey}` (Staff-Only)**: Per-room, per-night lock (`lockType: 'booking' | 'hold' | 'out_of_order'`, `bookingId`, `holdId`, `status`). Contains zero guest PII.
7. **`bookings/{bookingId}`**: `confirmationCode` (6-char Crockford Base32), category/room assignment, `[checkIn, checkOut)` exclusive UTC date range (`1..30` nights), guest info, `status` (`pending_payment | confirmed | checked_in | checked_out | cancelled | no_show`), `paymentStatus`, integer `totalCentavos`/`paidCentavos`/`balanceCentavos`, `source`, `stayTokenHash` (SHA-256), `placementPreference`.
8. **`holds/{holdId}`**: Messenger/Viber/Front-Desk inventory holds with `expiresAt`, `status` (`active | converted | expired | cancelled`), `paymentSessionId`, `checkoutUrl`, `bookingId`.
9. **`paymentSessions/{sessionId}`**: PayMongo v2 session mirror (`paymongoSessionId`, `methodHint`, `amountCentavos`, `status`, `checkoutUrl`, `idempotencyKey`, `paidAt`). Indexed via `collectionGroup('paymentSessions')`.
10. **`webhookEvents/{eventId}`**: Idempotent PayMongo `evt_...` deduplication records.
11. **`idempotency/{key}`**: Client operation deduplication records.
12. **`rateCalendars/{calendarId}`**: Deterministic seasonal and day-of-week PHP rate rules (`rateCentavos` override or `multiplierBps`, `priority`).
13. **`auditLogs/{logId}`**: Immutable operational and webhook audit trail.

---

## 5. Two-Level Transactional Concurrency & PayMongo API v2

### 5.1 Deterministic Slot Locking
Every booking, hold, move-room, and extend-stay mutation executes inside a single Firestore transaction:
1. Compute `nights = nightsOf(checkIn, checkOut)` using strict UTC calendar arithmetic.
2. Gather all `availability/{categoryId}_{date}` refs, all `roomSchedules/{roomId}_{date}` refs (if `roomId !== null`), `idempotency/{key}`, and entity refs.
3. Sort all document references lexicographically by `.path` before calling `tx.getAll(...)` to prevent lock-order inversion.
4. Enforce `idempotency/{key}` uniqueness, `canSellCategoryNight(...)`, and `!roomSchedule.exists`.
5. Commit inventory updates, schedule locks, entity writes, idempotency marker, and audit log atomically.

### 5.2 PayMongo API v2 Gateway & Webhook Pipeline
- `PaymentGateway` abstracts `createCheckoutSession`, `verifyWebhookSignature`, and `parseWebhookEvent`.
- Supported payment methods: `['qrph', 'gcash', 'paymaya', 'card']` in `PHP` integer centavos, embedding `metadata: { propertyId, sessionId, targetType, targetId }`.
- `paymongoWebhook` verifies `Paymongo-Signature` (`t=...,te=...,li=...`), checks timestamp replay window (`<= 300s`), selects `li` for live keys (`sk_live_`) or `te` for test keys, computes HMAC-SHA256 over `${t}.${rawBody}`, and compares via `crypto.timingSafeEqual` after equal-length verification.
- Holds paid after expiry (`hold.status === 'expired' | 'cancelled'`) record the payment session as `paid` and emit an `auditLogs` entry (`payment.late_after_hold_expiry`, `requiresRefund: true`) without decrementing `activeHolds` below zero or overselling physical rooms.
- Emulator/dev-only `getDevPaymentSession` and `simulatePaymongoWebhook` operate strictly when `PAYMONGO_SECRET_KEY` is unset and emulator/dev flags are active.

---

## 6. Deterministic Operations Research (`@hms/revenue`)

1. **Belobaba 1989 EMSR-b** (`https://doi.org/10.1287/opre.37.2.183`): Acklam rational normal inverse (`normalInv`), nested fare-class aggregation, protection levels (`emsrbProtectionLevels`), and booking limits (`emsrbBookingLimits`).
2. **Opt-In Subramanian 1999** (`https://doi.org/10.1287/trsc.33.2.147`): Default `optIn = false` yields `overbookingBuffer = 0`; when opted in, computes exact Binomial denied-boarding risk limit via log-gamma (`lgamma`) and finite-horizon deterministic DP value iteration (`subramanianDpBookingPolicy`) returning integer centavo value tables and accept thresholds.
3. **Seasonal PHP Rate Calendars & Inventory Guard**: Deterministic rule filtering by date range and UTC weekday, sorted by `priority` descending then `id` ascending, plus `computeEffectiveSellLimit` defaulting `overbookingBuffer = 0`.

---

## 7. Frontend Design System & Command Center (`apps/web`)

### 7.1 60-30-10 Visual System & Accessibility
- **Palette:** `#FAF9F7` canvas (60%), `#FFFFFF` cards/surfaces with `1px solid #E5E7EB` borders (30%), `#0F4C5C` primary brand accent reserved for primary actions and active navigation (10%).
- **Typography:** `Inter` (`next/font/google`), `tabular-nums` on every room number, date, PHP amount, KPI, and table numeric cell.
- **5 Reserved Status Colors (always paired with text labels):** `vacant_ready` (emerald), `occupied` (blue), `arriving` (amber), `dirty` (orange), `out_of_order` (neutral gray).
- **Interaction Discipline:** `<= 3` clicks for core workflows (`QuickBookDrawer`, `CreateHold`, `CheckIn`, `MoveRoom`), progressive disclosure on cards, URL-driven 520px `Sheet` drawers, `Cmd+K` command palette, and WCAG 2.2 AA compliance (0 serious/critical `@axe-core/playwright` violations).

### 7.2 Live Sync & Offline/Brownout Resilience
- Client-only Firebase initialization (`typeof window !== 'undefined'`).
- Production uses `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` with memory fallback and a non-blocking brownout banner on `isFromCache` / offline; emulator mode uses `memoryLocalCache()` for clean role-switch isolation.
- Firestore `onSnapshot(..., { includeMetadataChanges: true })` feeds TanStack Query cache (`queryClient.setQueryData`). Zustand holds UI-only state (`navCollapsed`, `activeFloorId`, `activeView`).

---

## 8. Phased Delivery Roadmap

1. **Phase 1:** Foundation (`@hms/domain`, `@hms/revenue`, `@hms/functions`, PayMongo v2, `firestore.rules`, Emulator test suite).
2. **Phase 2:** Staff Web Shell, `/admin/front-desk` (KPI strip, SVG Floor-Plan Map, Room Grid, 14-Day Tape Chart + dnd-kit, URL Drawers, `Cmd+K`), `/admin/holds`, `/admin/setup/floor-plan`, `/hk`, `/dev/paymongo-simulator/[sessionId]`, `/stay/[token]`.
3. **Phase 3:** Guest Storefront & Self-Service Stay Portal enhancements (category availability search, instant PayMongo Checkout flow, QR Ph stay balance settlement).
4. **Phase 4:** Housekeeping Operations & Maintenance (shift assignment boards, room inspection checklists, out-of-order block scheduling).
5. **Phase 5:** Revenue Management, Seasonal PHP Rate Calendars & EMSR-b Analytics (interactive rate rule builder, Belobaba EMSR-b & Subramanian DP protection visualizations).
6. **Phase 6:** Production Hardening, Observability & Launch (structured Cloud Logging dashboards, latency/error SLO alerts, Firestore TTL & backup policies, production PayMongo webhook cutover).
