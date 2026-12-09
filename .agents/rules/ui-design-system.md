# UI Design System & Accessibility

Follow the Grounded, Heritage-Manila, Crisp architectural ledger standard documented in `.impeccable.md`:

1. **60-30-10 OKLCH Brand-Tinted Tokens (Hue 212°):** Light and dark palettes derive neutrals from the deep teal brand hue (`212°`) in perceptually uniform OKLCH (avoid pure `#FFFFFF` or `#000000` in UI tokens; reserve solid `#FFFFFF`/`#111827` strictly for `@media print` paper sheets): 60% canvas/surface, 30% crisp `>= 3:1` borders & secondary text, 10% brand accent strictly for primary actions and active navigation.
2. **Typography & Tabular Figures:** Pair `Bitter` (display & headings) with `Source Sans 3` (body, controls, and ledger tables) via `next/font/google`, and apply `tabular-nums` to all room numbers, dates, PHP amounts, KPI metrics, and table numeric cells.
3. **5 Reserved Room Status Colors:** `vacant_ready` (emerald), `occupied` (blue), `arriving` (amber), `dirty` (orange), `out_of_order` (neutral slate) paired with visible text labels.
4. **Interaction & Accessibility:** Complete primary front-desk flows in `<= 3` clicks, use URL-driven 520px `Sheet` drawers, enforce progressive disclosure, keep placeholders `>= 4.5:1`, and maintain `0` serious/critical `@axe-core/playwright` WCAG 2.2 AA violations across Light and Dark modes.
5. **Live Sync & Brownout Resilience:** Initialize Firebase client-side only; feed `onSnapshot` metadata updates into TanStack Query; keep Zustand UI-only.
6. **Unmistakable Button Signifiers Without Rounded Border Clashes:** Visually separate every `<button>`, tab, filter pill, KPI filter card, and action link from static surfaces with uniform `1px` `>= 3:1` borders, subtle bottom inset depth (`shadow-[inset_0_-1px_0_rgba(15,35,42,0.16),0_1px_2px_rgba(15,35,42,0.08)]`), `font-semibold`, hover tint, `active:translate-y-px` press feedback, and `focus-visible` outlines. Do NOT combine `border-b-2` with rounded corners (`border-accent-on-rounded`) or use decorative `backdrop-blur` glassmorphism. Respect Fitts's Law (`h-9`/`h-10` desktop, `>= 44x44px` on `/hk`), mark decorative cues `aria-hidden="true"`, and animate `transition-[background-color,border-color,box-shadow,transform]` (never `transition-all`).

Verify with: `npx impeccable --json apps/web/src` and `npm run e2e`
