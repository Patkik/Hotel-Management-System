# Phase 2 Implementation Plan — Staff Web Shell, Front Desk Command Center, Holds & Floor-Plan Editor

**Goal:** Deliver `apps/web` (`@hms/web`) using Next.js 15 App Router, Tailwind CSS v4, shadcn/ui, dnd-kit, TanStack Query, TanStack Table v8, Zustand, and Lucide with full live sync, brownout resilience, and WCAG 2.2 AA accessibility.

## Scope & Strict Boundaries
- 60-30-10 visual system (`#FAF9F7` canvas, `#FFFFFF` cards, `#E5E7EB` 1px borders, `#0F4C5C` brand accent, Inter + `tabular-nums`, 5 reserved status colors paired with text labels).
- Client-only Firebase initialization (`typeof window !== 'undefined'`); `memoryLocalCache()` in emulator mode, `persistentLocalCache` + brownout banner in production.
- Firestore `onSnapshot(..., { includeMetadataChanges: true })` feeding TanStack Query; Zustand for UI-only state.
- Core front-desk actions complete in `<= 3` clicks; all payments route through PayMongo API v2 / dev simulator.

## Deliverables
1. **Design Tokens, Providers & App Shell**:
   - `globals.css` Tailwind v4 `@theme`, `Inter` font, `tabular-nums` utilities.
   - `lib/firebase.ts`, `lib/functions.ts`, `lib/queries.ts`, `stores/ui.ts`, `components/Providers.tsx`, `components/BrownoutBanner.tsx`.
   - Collapsible `NavRail` (`240px`/`64px`), `TopBar` (`56px`, `Cmd+K` trigger, `businessDate`, alerts, `+ New Booking`), and `/login` with emulator role switcher.
2. **Front Desk Command Center (`/admin/front-desk`)**:
   - Toggleable KPI Filter Strip (`Vacant Ready`, `Occupied %`, `Arriving Today`, `Needs Attention`).
   - Interactive Snap-to-Grid SVG Floor-Plan Map rendering room boxes, `stairs`, `elevator`, `hallway`, `connecting_door`, `lobby`, and placement tags (`ground_floor`, `near_elevator`, `quiet`, `street_side`) for *Casa Mabini Boutique Hotel* (Floors 1–3, Rooms 101–304).
   - Room Status Grid with progressive disclosure.
   - 14-Day Tape Chart with `dnd-kit` (`PointerSensor` + `KeyboardSensor`) Unassigned Arrivals drag-and-drop calling `moveRoom` with optimistic rollback + Sonner toast.
   - URL-driven 520px `Sheet` drawers (`BookingDrawer`, `RoomDrawer`, `QuickBookDrawer`) + `Cmd+K` Command Palette.
3. **Holds, Floor-Plan Editor, Housekeeping & Portals**:
   - `/admin/holds` (Messenger / Viber / Front Desk holds board, PayMongo links, Create/Cancel Hold).
   - `/admin/setup/floor-plan` (Admin/Owner 20px snap-to-grid SVG room & element editor calling `saveFloorPlan`).
   - `/hk` (mobile-first housekeeping view with `>= 44x44px` tap targets).
   - `/dev/paymongo-simulator/[sessionId]` (unauthenticated emulator/dev payment completion/failure trigger).
   - `/stay/[token]` (guest-safe stay portal using `getPublicStayByToken` + `createPublicStayPaymentSession`).

## Verification Gates
- `npm run verify` exits `0`.
- `npm run e2e` exits `0` with `@axe-core/playwright` reporting `0` serious/critical WCAG 2.2 violations and `<= 3`-click flow assertions passing.
