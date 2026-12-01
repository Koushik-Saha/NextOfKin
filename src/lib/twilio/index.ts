import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import twilio from "twilio";

export type Sms = { to: string; body: string };

export async function sendSms(sms: Sms): Promise<void> {
  // Tests read texts from this folder instead of sending them. Never honored in production.
  const outbox = process.env.SMS_OUTBOX_DIR;
  if (outbox && process.env.NODE_ENV !== "production") {
    await mkdir(outbox, { recursive: true });
    await writeFile(path.join(outbox, `${Date.now()}-${randomUUID()}.json`), JSON.stringify(sms));
    return;
  }
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) {
    throw new Error("Twilio is not configured");
  }
  await twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN).messages.create({
    from: TWILIO_FROM_NUMBER,
    ...sms,
  });
}
