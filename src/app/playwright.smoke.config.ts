import { defineConfig } from "@playwright/test";
import config from "./playwright.config";

// Checks a deployed build, like a Cloudflare version preview, before it takes
// traffic: SMOKE_URL=https://... pnpm exec playwright test -c playwright.smoke.config.ts
const baseURL = process.env.SMOKE_URL;
if (!baseURL) {
  throw new Error("Set SMOKE_URL to the build under test");
}

export default defineConfig({
  ...config,
  testMatch: "*.smoke.ts",
  webServer: undefined,
  use: { ...config.use, baseURL },
});
