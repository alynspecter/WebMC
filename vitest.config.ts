import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/test/**/*.test.ts", "apps/client/src/local/**/*.test.ts"],
    environment: "node",
  },
});
