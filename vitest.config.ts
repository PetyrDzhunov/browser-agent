import { defineConfig } from "vitest/config";

// Some tests start a real browser.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 } });
