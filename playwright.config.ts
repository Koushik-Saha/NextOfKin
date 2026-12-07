import { defineConfig, devices } from "@playwright/test";
import { PORT } from "./tests/e2e/env";

// A dedicated port, so tests never run against some other app on 3000.
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  // Compiles every page and route once, one at a time, before the tests start (see warm-up.ts).
  globalSetup: "./tests/e2e/warm-up.ts",
  forbidOnly: Boolean(process.env.CI),
  // The dev server compiles each page the first time it is opened, which can take several seconds.
  expect: { timeout: 15_000 },
  timeout: 60_000,
  // On CI, one quiet retry, reported as "flaky" rather than hidden, and 2 workers for small machines.
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    ...devices["Desktop Chrome"],
    // Set PLAYWRIGHT_CHANNEL=chrome to use installed Chrome instead of a downloaded browser.
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  // Step 21: the golden path moves the server's clock, so it runs alone, after everything else.
  projects: [
    { name: "main", testIgnore: /golden-path\.spec\.ts$/ },
    { name: "golden-path", testMatch: /golden-path\.spec\.ts$/, dependencies: ["main"] },
  ],
  webServer: {
    command: "npx tsx tests/e2e/server.ts",
    url: baseURL,
    reuseExistingServer: false,
    // Server logs appear with the test output, so a failure on the server side is visible.
    stdout: "pipe",
    stderr: "pipe",
    // Lets the server remove its throwaway database before it exits.
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
