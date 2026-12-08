import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/server.ts", "src/types/**", "src/scripts/**"],
      // a little under today's numbers (Phase 10): a drop fails `npm run test:coverage`
      thresholds: { statements: 85, branches: 72, functions: 85, lines: 88 },
    },
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          // Starts a real single-node replica set (or uses TEST_MONGODB_URI).
          globalSetup: ["tests/integration/global-setup.ts"],
          testTimeout: 30_000,
          hookTimeout: 180_000,
          // Files share one database server; run them sequentially for determinism.
          fileParallelism: false,
        },
      },
      {
        test: {
          name: "sandbox",
          // real razorpay test mode, skipped without RAZORPAY_TEST_KEY_ID/SECRET
          include: ["tests/sandbox/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
