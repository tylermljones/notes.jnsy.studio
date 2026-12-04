import { defineConfig, devices } from "@playwright/test";

// Runs against the static export in ./out, so run `npm run build` first (`npm run test:e2e` does both).
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:4173",
    ...devices["Desktop Chrome"],
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
  webServer: {
    command: "node tests/e2e/serve.mjs",
    url: "http://localhost:4173",
    reuseExistingServer: false,
  },
});
