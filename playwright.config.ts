import { defineConfig, devices } from "@playwright/test";

// A dedicated port, so tests never run against some other app on 3000.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    ...devices["Desktop Chrome"],
    // Set PLAYWRIGHT_CHANNEL=chrome to use installed Chrome instead of a downloaded browser.
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  webServer: {
    command: `npm run dev -- --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
