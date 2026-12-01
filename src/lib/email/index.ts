import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Resend } from "resend";

export type Email = { to: string; subject: string; text: string; html: string };

export async function sendEmail(email: Email): Promise<void> {
  // Tests read emails from this folder instead of sending them. Never honored in production.
  const outbox = process.env.EMAIL_OUTBOX_DIR;
  if (outbox && process.env.NODE_ENV !== "production") {
    await mkdir(outbox, { recursive: true });
    await writeFile(path.join(outbox, `${Date.now()}-${randomUUID()}.json`), JSON.stringify(email));
    return;
  }
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM) throw new Error("RESEND_API_KEY and EMAIL_FROM must be set");
  const { error } = await new Resend(RESEND_API_KEY).emails.send({ from: EMAIL_FROM, ...email });
  if (error) throw new Error(`Resend rejected the email: ${error.name}`);
}
