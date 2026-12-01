import { createHmac, timingSafeEqual } from "node:crypto";

export function requireSecret(name: "SESSION_SECRET" | "MAGIC_LINK_SECRET"): string {
  const value = process.env[name] ?? "";
  if (value.length < 32 || value.startsWith("replace-")) {
    throw new Error(`${name} must be set to a random value of at least 32 characters`);
  }
  return value;
}

/** `purpose` keeps hashes made for one use from ever being valid for another. */
export function keyedHash(
  secret: "SESSION_SECRET" | "MAGIC_LINK_SECRET",
  purpose: string,
  value: string,
): string {
  return createHmac("sha256", requireSecret(secret))
    .update(`${purpose}:${value}`)
    .digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}
