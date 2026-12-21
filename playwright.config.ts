import { defineConfig, devices } from "@playwright/test";

// Runs against the built app (`next start`), so run `npm run build` first (`npm run test:e2e` does both).
// Live links use an in-memory store here, and poll fast so the sync test is quick.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:4173",
    ...devices["Desktop Chrome"],
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  },
  webServer: {
    command: "npx next start -p 4173",
    env: { LIVE_STORE: "memory" },
    url: "http://localhost:4173",
    reuseExistingServer: false,
  },
});
