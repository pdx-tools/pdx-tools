import { defineConfig, devices } from "@playwright/test";

// Browser tests require the database services started by `mise run test:app:e2e`.
export default defineConfig({
  testDir: "./e2e",
  // All tests share one database, which each test resets.
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:3000",
    actionTimeout: 15_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "mise run serve:api:test",
      url: "http://localhost:8081/healthz",
      // Let mise stop its child processes before a forced shutdown.
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
      reuseExistingServer: !process.env.CI,

      timeout: 300_000,
    },
    {
      command: "pnpm run preview --mode test --strictPort",
      url: "http://localhost:3000",
      reuseExistingServer: !process.env.CI,
    },
  ],
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          // Draw WebGL with Vulkan on Linux (lavapipe in CI) and Metal on macOS,
          // where WebGPU draws too. SwiftShader takes seconds for an EU4 frame.
          args: [
            "--enable-unsafe-webgpu",
            "--enable-features=Vulkan",
            process.platform === "linux"
              ? "--use-angle=vulkan"
              : process.platform === "darwin"
                ? "--use-angle=metal"
                : "--use-angle=swiftshader",
            "--ignore-gpu-blocklist",
          ],
        },
      },
    },
  ],
});
