import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { startScratchDb } from "../support/scratch-db";
import { OUTBOX, PORT } from "./env";

// Starts `next dev` on a throwaway database with emails going to a folder. Every value is set
// explicitly, because values in the environment win over .env: nothing real can be reached.
async function main() {
  rmSync(OUTBOX, { recursive: true, force: true });
  const db = await startScratchDb();
  const next = spawn("npx", ["next", "dev", "--port", String(PORT)], {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: db.url,
      APP_URL: `http://localhost:${PORT}`,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      MAGIC_LINK_SECRET: randomBytes(32).toString("hex"),
      EMAIL_OUTBOX_DIR: OUTBOX,
      RESEND_API_KEY: "",
      TWILIO_ACCOUNT_SID: "",
      TWILIO_AUTH_TOKEN: "",
      AWS_ACCESS_KEY_ID: "",
      AWS_SECRET_ACCESS_KEY: "",
    },
  });
  let stopping = false;
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    next.kill("SIGTERM");
    await db.stop();
    process.exit(code);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void stop(0));
  next.on("exit", (code) => void stop(code ?? 1));
}

void main();
