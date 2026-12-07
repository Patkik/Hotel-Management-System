# Architecture & Workspace Boundaries

Enforce the strict acyclic monorepo dependency graph across all packages and apps:

- `@hms/revenue` (`packages/revenue`): Pure TypeScript 5 deterministic OR math. Zero Firebase or workspace imports.
- `@hms/domain` (`packages/domain`): Pure TypeScript 5 + `zod` contracts, money/date helpers, state transitions, and DTOs. Zero Firebase imports.
- `@hms/functions` (`packages/functions`): Firebase Cloud Functions v2 (`engines.node: "22"`), `firebase-admin`, `firebase-functions`, `@hms/domain`, `@hms/revenue`.
- `@hms/web` (`apps/web`): Next.js 15 App Router, React 19, modular `firebase` client SDK, `@hms/domain`. Never import `@hms/functions` or `firebase-admin`.

Additional invariants:
1. `@hms/revenue` and `@hms/domain` MUST emit compiled `dist/*.js` and `dist/*.d.ts` before `@hms/functions` and `@hms/web` build.
2. Enable `strict`, `noUncheckedIndexedAccess`, and `noImplicitOverride` via `tsconfig.base.json`.
3. Disallow `any` in `packages/*` (`@typescript-eslint/no-explicit-any: error`).
4. Keep all CLI scripts cross-platform Node `.mjs` for Windows `pwsh`.

Verify with: npm run typecheck
