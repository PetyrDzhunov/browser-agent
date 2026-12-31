import { defineConfig } from "vitest/config";

// Some tests start a real browser. More than a few at once make each other time out.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], testTimeout: 30_000, maxWorkers: 2, maxConcurrency: 2 },
});
