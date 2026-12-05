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

/**
 * Whether a webhook really came from Twilio (Spec §5): X-Twilio-Signature over the public URL
 * Twilio called and every posted field. With no auth token configured nothing is trusted.
 */
export function isTwilioSignatureValid(
  url: string,
  params: Record<string, string>,
  signature: string | null,
): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token || !signature) return false;
  return twilio.validateRequest(token, signature, url, params);
}

/** A reply in the webhook's own answer (TwiML), so no second request to Twilio is needed. */
export function twimlReply(message: string | null): Response {
  const escaped = message?.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const body = escaped
    ? `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escaped}</Message></Response>`
    : `<?xml version="1.0" encoding="UTF-8"?><Response/>`;
  return new Response(body, {
    headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store" },
  });
}
