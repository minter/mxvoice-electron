import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.js'],
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
      include: ['src/main/modules/**/*.js', 'src/renderer/modules/**/*.js'],
      exclude: ['**/README.md'],
      thresholds: {
        lines: 60,
        functions: 61,
        statements: 60,
        branches: 54,
      },
      reportOnFailure: true,
    },
  },
});
