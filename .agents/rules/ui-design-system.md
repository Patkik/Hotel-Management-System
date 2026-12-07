# UI Design System & Accessibility

Follow the calm, visual Philippine boutique hotel command center standard in `apps/web`:

1. **60-30-10 Color Tokens:** `#FAF9F7` canvas (60%), `#FFFFFF` cards with `1px solid #E5E7EB` borders (30%), `#0F4C5C` brand accent strictly for primary actions and active navigation (10%).
2. **Typography & Tabular Figures:** Use `Inter` via `next/font/google` and apply `tabular-nums` to all room numbers, dates, PHP amounts, KPI metrics, and table numeric cells.
3. **5 Reserved Room Status Colors:** `vacant_ready` (emerald), `occupied` (blue), `arriving` (amber), `dirty` (orange), `out_of_order` (neutral gray) — always paired with visible text labels.
4. **Interaction & Accessibility:** Complete primary front-desk flows in `<= 3` clicks, use URL-driven 520px `Sheet` drawers, enforce progressive disclosure, and maintain `0` serious/critical `@axe-core/playwright` WCAG 2.2 violations.
5. **Live Sync & Brownout Resilience:** Initialize Firebase client-side only; feed `onSnapshot` metadata updates into TanStack Query; keep Zustand UI-only.

Verify with: npm run e2e
