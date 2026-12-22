import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Browser tests need Chrome and a build, so they have a command of their own.
    exclude: ['node_modules/**', process.env.BROWSER_TESTS ? '' : 'tests/browser/**'].filter(Boolean),
    testTimeout: 30_000,
  },
});
