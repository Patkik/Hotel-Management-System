---
name: hms-ui-patterns
description: Use when building Next.js 15 App Router pages, 60-30-10 Tailwind v4 components, SVG floor plans, dnd-kit tape charts, URL Sheet drawers, or accessible UI in apps/web.
---

# HMS UI Patterns (`apps/web`)

Build calm, visual, responsive front-desk and housekeeping interfaces using Next.js 15 App Router, Tailwind CSS v4, shadcn/ui, dnd-kit, TanStack Query, TanStack Table v8, Zustand, and Lucide.

## Visual & State Rules

1. **60-30-10 Palette & Typography**:
   - Canvas `#FAF9F7`, surface cards `#FFFFFF` with `1px solid #E5E7EB` borders, `#0F4C5C` brand accent on primary actions and active navigation only.
   - Load `Inter` via `next/font/google` and apply `tabular-nums` to room numbers, dates, PHP amounts, KPIs, and table numeric cells.
   - Always pair the 5 room status colors (`vacant_ready`, `occupied`, `arriving`, `dirty`, `out_of_order`) with text labels.
2. **Client-Only Firebase + TanStack Query Sync**:
   - Guard `apps/web/src/lib/firebase.ts` strictly with `typeof window !== 'undefined'`.
   - Use `memoryLocalCache()` when `NEXT_PUBLIC_USE_EMULATORS === 'true'`; use `persistentLocalCache` + non-blocking `BrownoutBanner` in production.
   - Subscribe via `onSnapshot(..., { includeMetadataChanges: true })` and write into TanStack Query cache; keep Zustand strictly UI-only.
3. **Workflow & Accessibility Ergonomics**:
   - Complete core front-desk actions in `<= 3` clicks with URL-driven 520px `Sheet` drawers (`?drawer=...`), `Cmd+K` palette, and `>= 44x44px` tap targets on `/hk`.
   - Support both `PointerSensor` and `KeyboardSensor` on `dnd-kit` drag-and-drop.
4. **Interactive Button Signifiers & Tactile Affordance**:
   - Frame every clickable `<button>`, tab, filter pill, KPI card, and action link clearly (`border-b-2`, `#64748B`/`#475569` secondary or `#94A3B8` ghost boundary vs static `#E5E7EB` cards, elevation shadow, `font-semibold`, `active:translate-y-px`, and `focus-visible` ring).
   - Keep decorative button cues (`Filter`, `Active`, `Open`) `aria-hidden="true"` so accessible names stay stable, and use `transition-[background-color,border-color,box-shadow,transform]` instead of `transition-all` so `disabled:opacity-50` never fades mid-hydration.

## Verification

Run `npm run verify && npm run e2e` and ensure `@axe-core/playwright` reports `0` serious or critical WCAG 2.2 violations.
