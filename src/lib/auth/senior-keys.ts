import { createHash, randomBytes } from "node:crypto";
import { keyedHash } from "./crypto";

/**
 * Personal links live for years, so their hash does not depend on SESSION_SECRET: changing that
 * secret must not cut every senior off. A plain hash is safe because the token is 32 random bytes.
 */
export function hashSeniorLink(token: string): string {
  return createHash("sha256").update(`senior-link:${token}`).digest("base64url");
}

export function newSeniorLink(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashSeniorLink(token) };
}

/** Phone numbers and 6-digit codes are guessable, so their hashes are keyed. */
export const hashPhone = (phone: string) => keyedHash("SESSION_SECRET", "senior-phone", phone);
export const hashCode = (phone: string, code: string) =>
  keyedHash("SESSION_SECRET", "senior-code", `${phone}:${code}`);

/** The one-day link in a morning check-in text (Step 11). Its own purpose, so it never opens door a. */
export function hashDayLink(token: string): string {
  return createHash("sha256").update(`senior-day:${token}`).digest("base64url");
}

export function newDayLink(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashDayLink(token) };
}
