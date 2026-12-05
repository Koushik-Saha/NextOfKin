import { tmpdir } from "node:os";
import path from "node:path";

export const PORT = 3100;
export const OUTBOX = path.join(tmpdir(), "nextofkin-e2e-outbox");
export const SMS_OUTBOX = path.join(tmpdir(), "nextofkin-e2e-sms");
/** Where the server writes the address of its throwaway database, so tests can set up families. */
export const DB_FILE = path.join(tmpdir(), "nextofkin-e2e-database");
/** The throwaway server's job secret, so a test can run the check-in sweep the way the cron does. */
export const CRON_SECRET = "e2e-only-cron-secret-0123456789abcdefghijklmnop";
