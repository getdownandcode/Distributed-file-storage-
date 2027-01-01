import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: { bindings: { GC_GRACE_MS: "0", TOKEN_SECRET: "test-only" } },
    }),
  ],
  test: { include: ["tests/*.test.ts"], silent: "passed-only" },
});
