import { track } from "@/lib/analytics";
import { requireSecret } from "@/lib/auth/crypto";
import {
  consumeMagicLinkToken,
  createMagicLinkToken,
  MAGIC_LINK_MINUTES,
} from "@/lib/auth/magic-link";
import { HOME, safeNextPath } from "@/lib/auth/next-path";
import { takeRateLimit } from "@/lib/auth/rate-limit";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { magicLinkEmail } from "@/lib/email/magic-link-email";

const HOUR = 3_600_000;
export const RESEND_COOLDOWN_MS = 60_000;

/**
 * Emails a sign-in link. It reports nothing back and never looks up whether the account exists, so
 * the caller cannot leak it. Over the limit, or if sending fails, the answer looks the same.
 */
export async function requestMagicLink(
  email: string,
  ip: string | null,
  next?: unknown,
  now = new Date(),
): Promise<void> {
  const limits = [
    { key: `email:${email}`, max: 5, windowMs: HOUR, cooldownMs: RESEND_COOLDOWN_MS },
    // Higher than the email limit: one home, hospital or phone carrier can share a single address.
    ...(ip ? [{ key: `ip:${ip}`, max: 20, windowMs: HOUR }] : []),
  ];
  // Setup mistakes fail loudly for everyone, instead of claiming a link was sent.
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  requireSecret("MAGIC_LINK_SECRET");
  try {
    const db = getDb();
    if (!(await takeRateLimit(db, limits, now))) return;
    const token = await createMagicLinkToken(db, email, now);
    // Built from APP_URL, never from the request's Host header, which the caller controls.
    const link = new URL("/api/v1/auth/verify", appUrl);
    link.searchParams.set("token", token);
    const path = safeNextPath(next);
    if (path !== HOME) link.searchParams.set("next", path);
    await sendEmail(magicLinkEmail(email, link.toString(), MAGIC_LINK_MINUTES));
  } catch (error) {
    // Name only: database and mail errors can contain the address or the link itself.
    console.error("Magic link request failed:", error instanceof Error ? error.name : "unknown");
  }
}

/** Signs in with a token. False if it is unknown, expired or already used. */
export async function signInWithToken(token: string, now = new Date()): Promise<boolean> {
  // One transaction: if the session cannot be created, the link is not used up.
  const session = await getDb().transaction(async (tx) => {
    const used = await consumeMagicLinkToken(tx, token, now);
    return used ? { id: await createSession(tx, used.userId, now), isNew: used.isNew } : null;
  });
  if (!session) return false;
  await setSessionCookie(session.id);
  // Step 20: the account was made by this link, so this is a sign-up.
  if (session.isNew) track("signup_completed");
  return true;
}
