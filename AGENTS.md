# Philippine Hotel Management System — Agent Engineering Contract

This repository implements a deterministic, staff-only floor-plan and room-visualization Hotel Management System for Philippine boutique hotels using Cloud Firestore, Firebase Cloud Functions v2 (Node 22, TypeScript 5 strict), PayMongo API v2, and Next.js 15 App Router.

## 1. Non-Negotiable Architecture & Scope Invariants

- **Acyclic Workspace DAG:**
  - `@hms/revenue` (`packages/revenue`) → *(zero workspace or Firebase dependencies)*
  - `@hms/domain` (`packages/domain`) → `zod` only *(zero Firebase dependencies)*
  - `@hms/functions` (`packages/functions`) → `@hms/domain`, `@hms/revenue`, `firebase-admin`, `firebase-functions`
  - `@hms/web` (`apps/web`) → `@hms/domain`, `firebase`
- **Integer Minor Units:** All monetary values are non-negative integers in `centavos` (`currency: 'PHP'`, `₱1.00 = 100` centavos). Binary floating-point math on money is forbidden.
- **PayMongo API v2 Exclusive Payment Rail:** All online checkout, Messenger/Viber hold links, `/stay/[token]` balance links, and counter QR Ph / GCash / Maya / Card settlements route strictly through `@hms/functions`'s `PaymentGateway` interface.
- **Deterministic Operations Research Only:** Revenue controls in `@hms/revenue` use pure deterministic OR formulas (Belobaba 1989 EMSR-b, opt-in Subramanian 1999, seasonal PHP rate calendars, `overbookingBuffer = 0` default). No predictive or generative endpoints exist.
- **Traditional Physical Room Operations:** Room status and key handoff follow front-desk and housekeeping workflows without hardware lock integrations.
- **Flat PHP Pricing:** Property room rates are flat PHP amounts in centavos with no statutory tax or discount calculators.
- **Staff-Only Room Visualization Firewall:** Guests and unauthenticated clients may read ONLY `roomCategories` and `availability`. Physical `rooms`, `floors`, and `roomSchedules` are strictly staff-only.

## 2. Tooling & Verification Discipline

- **Context7 Gate:** Query `context7_context7` (`resolve-library-id` → `query-docs`) before writing or changing version-sensitive Next.js 15, Firebase, Tailwind v4, shadcn/ui, dnd-kit, TanStack, Zod, Vitest, or Playwright code.
- **TDD & Emulator Verification:** Write failing unit/emulator tests before production implementation. Run `npm run verify` and `npm run test:emulator` before claiming completion.
- **Security Rules Delegation:** Only `firestore-rules-author` edits `firestore.rules` and `tests/rules/firestore.rules.test.ts`.
- **Windows `pwsh` Compatibility:** Keep all runner scripts in cross-platform Node `.mjs` under `scripts/`.

## 3. Rules & Skills Index

- Rules: `.agents/rules/architecture.md`, `.agents/rules/firestore-and-security.md`, `.agents/rules/payments-and-prohibitions.md`, `.agents/rules/revenue-math.md`, `.agents/rules/ui-design-system.md`.
- Skills: `.agents/skills/hms-domain/`, `.agents/skills/hms-revenue-or/`, `.agents/skills/firestore-transactions/`, `.agents/skills/firestore-rules-testing/`, `.agents/skills/paymongo-v2-gateway/`, `.agents/skills/hms-ui-patterns/`.
