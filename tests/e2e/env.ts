import { tmpdir } from "node:os";
import path from "node:path";

export const PORT = 3100;
export const OUTBOX = path.join(tmpdir(), "nextofkin-e2e-outbox");
export const SMS_OUTBOX = path.join(tmpdir(), "nextofkin-e2e-sms");
/** Where the server writes the address of its throwaway database, so tests can set up families. */
export const DB_FILE = path.join(tmpdir(), "nextofkin-e2e-database");
/** The throwaway server's job secret, so a test can run the check-in sweep the way the cron does. */
export const CRON_SECRET = "e2e-only-cron-secret-0123456789abcdefghijklmnop";
/**
 * Step 20: stand-ins for Sentry and Umami on this port (tests/e2e/outside.ts). What they receive
 * is written to these folders, one file per request, so a test can read exactly what left the app.
 */
export const OUTSIDE_PORT = 3101;
export const SENTRY_INBOX = path.join(tmpdir(), "nextofkin-e2e-sentry");
export const UMAMI_INBOX = path.join(tmpdir(), "nextofkin-e2e-umami");
/**
 * Step 21: the server's clock offset in ms (tests/e2e/fake-clock.cjs). Only the golden path moves
 * it, and it runs alone, after every other spec.
 */
export const CLOCK_FILE = path.join(tmpdir(), "nextofkin-e2e-clock");
