import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.js'],
    testTimeout: 10000,
    // Needed for node-sqlite3-wasm WASM initialization
    pool: 'forks',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
      include: ['src/main/modules/**/*.js', 'src/renderer/modules/**/*.js'],
      exclude: ['**/README.md'],
      thresholds: {
        lines: 59,
        functions: 60,
        statements: 59,
        branches: 53,
      },
      reportOnFailure: true,
    },
  },
});
