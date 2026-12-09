import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 30000,
    projects: [
      {
        test: {
          name: 'rules',
          environment: 'node',
          isolate: true,
          include: ['tests/rules/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'functions',
          environment: 'node',
          isolate: false,
          setupFiles: ['packages/functions/test/setup-inprocess-http.ts'],
          include: ['packages/functions/test/**/*.test.ts'],
        },
      },
    ],
  },
});
