import { defineConfig } from "vitest/config";

// Infra tests run on their own: `npm run test:infra` (root vitest.config.ts excludes infra/**).
export default defineConfig({
  root: import.meta.dirname,
  test: { include: ["test/**/*.test.ts"], environment: "node", testTimeout: 60_000 },
});
