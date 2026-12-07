import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startScratchDb } from "../support/scratch-db";
import {
  CLOCK_FILE,
  CRON_SECRET,
  DB_FILE,
  OUTBOX,
  OUTSIDE_PORT,
  PORT,
  SENTRY_INBOX,
  SMS_OUTBOX,
  UMAMI_INBOX,
} from "./env";
import { startOutside } from "./outside";

// Starts `next dev` on a throwaway database with emails going to a folder. Every value is set
// explicitly, because values in the environment win over .env: nothing real can be reached.
async function main() {
  for (const folder of [OUTBOX, SMS_OUTBOX, SENTRY_INBOX, UMAMI_INBOX])
    rmSync(folder, { recursive: true, force: true });
  rmSync(CLOCK_FILE, { force: true });
  const outside = startOutside();
  const sentryDsn = `http://e2e@127.0.0.1:${OUTSIDE_PORT}/1`;
  const db = await startScratchDb();
  writeFileSync(DB_FILE, db.url);
  const files = mkdtempSync(path.join(tmpdir(), "nok-e2e-files-"));
  const next = spawn("npx", ["next", "dev", "--port", String(PORT)], {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: db.url,
      APP_URL: `http://localhost:${PORT}`,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      CRON_SECRET,
      MAGIC_LINK_SECRET: randomBytes(32).toString("hex"),
      EMAIL_OUTBOX_DIR: OUTBOX,
      SMS_OUTBOX_DIR: SMS_OUTBOX,
      STORAGE_LOCAL_DIR: files,
      S3_BUCKET: "",
      RESEND_API_KEY: "",
      TWILIO_ACCOUNT_SID: "",
      TWILIO_AUTH_TOKEN: "",
      TWILIO_FROM_NUMBER: "",
      AWS_ACCESS_KEY_ID: "",
      AWS_SECRET_ACCESS_KEY: "",
      // Lets a saved page start with no connection (see next.config.ts).
      NOK_E2E_OFFLINE: "1",
      // Step 20: Sentry and Umami are the local stand-ins in outside.ts.
      SENTRY_DSN: sentryDsn,
      NEXT_PUBLIC_SENTRY_DSN: sentryDsn,
      SENTRY_AUTH_TOKEN: "",
      UMAMI_SCRIPT_URL: `http://127.0.0.1:${OUTSIDE_PORT}/umami/script.js`,
      UMAMI_WEBSITE_ID: "e2e-site",
      // Step 21: a clock the golden path can move (real time until it does).
      NODE_OPTIONS: [
        process.env.NODE_OPTIONS,
        `--require=${path.resolve("tests/e2e/fake-clock.cjs")}`,
      ]
        .filter(Boolean)
        .join(" "),
      NOK_CLOCK_FILE: CLOCK_FILE,
    },
  });
  let stopping = false;
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    next.kill("SIGTERM");
    outside.close();
    await db.stop();
    rmSync(DB_FILE, { force: true });
    rmSync(CLOCK_FILE, { force: true });
    rmSync(files, { recursive: true, force: true });
    process.exit(code);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void stop(0));
  next.on("exit", (code) => void stop(code ?? 1));
}

void main();
