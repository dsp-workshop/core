import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    conditions: ["@dspws/source"],
  },
  ssr: {
    resolve: {
      conditions: ["@dspws/source"],
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
