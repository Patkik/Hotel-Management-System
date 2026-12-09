import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      'tests/rules/**',
      'packages/functions/test/**',
      'apps/web/e2e/**',
    ],
    projects: [
      {
        test: {
          name: 'scripts',
          environment: 'node',
          isolate: false,
          include: ['scripts/**/*.test.mjs'],
        },
      },
      {
        test: {
          name: 'domain',
          environment: 'node',
          isolate: false,
          include: ['packages/domain/src/**/*.test.ts', 'packages/domain/test/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'revenue',
          environment: 'node',
          isolate: false,
          include: ['packages/revenue/src/**/*.test.ts', 'packages/revenue/test/**/*.test.ts'],
        },
      },
      {
        resolve: {
          alias: {
            '@': path.resolve(rootDir, 'apps/web/src'),
          },
        },
        test: {
          name: 'web-node',
          environment: 'node',
          isolate: false,
          include: ['apps/web/src/lib/**/*.test.ts', 'apps/web/src/stores/**/*.test.ts'],
        },
      },
      {
        oxc: {
          jsx: {
            runtime: 'automatic',
          },
        },
        resolve: {
          alias: {
            '@': path.resolve(rootDir, 'apps/web/src'),
          },
        },
        test: {
          name: 'web',
          environment: 'jsdom',
          isolate: true,
          globals: true,
          include: ['apps/web/src/**/*.test.tsx', 'apps/web/test/**/*.test.{ts,tsx}'],
        },
      },
    ],
  },
});
