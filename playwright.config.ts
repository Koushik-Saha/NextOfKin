import { defineConfig, devices } from "@playwright/test";
import { PORT } from "./tests/e2e/env";

// A dedicated port, so tests never run against some other app on 3000.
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
    command: "npx tsx tests/e2e/server.ts",
    url: baseURL,
    reuseExistingServer: false,
    // Lets the server remove its throwaway database before it exits.
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
