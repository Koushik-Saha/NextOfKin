import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { magicLinkTokens, users } from "@/db/schema";
import type { DbOrTx } from "@/lib/db";
import { keyedHash } from "./crypto";

export const MAGIC_LINK_MINUTES = 15;

export function hashMagicLinkToken(token: string): string {
  return keyedHash("MAGIC_LINK_SECRET", "magic-link", token);
}

/** Returns the raw token, for the email only. The database gets nothing but its hash. */
export async function createMagicLinkToken(
  db: DbOrTx,
  email: string,
  now = new Date(),
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(magicLinkTokens).values({
    email,
    tokenHash: hashMagicLinkToken(token),
    expiresAt: new Date(now.getTime() + MAGIC_LINK_MINUTES * 60_000),
  });
  return token;
}

/**
 * Uses a token up and returns its user, creating the user on first sign-in. Null if the token is
 * unknown, expired or already used. The single UPDATE is what makes it single-use: of two requests
 * racing with the same token, only one can match `used_at IS NULL`.
 */
export async function consumeMagicLinkToken(
  db: DbOrTx,
  token: string,
  now = new Date(),
): Promise<{ userId: string; isNew: boolean } | null> {
  const [used] = await db
    .update(magicLinkTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(magicLinkTokens.tokenHash, hashMagicLinkToken(token)),
        isNull(magicLinkTokens.usedAt),
        gt(magicLinkTokens.expiresAt, now),
      ),
    )
    .returning({ id: magicLinkTokens.id, email: magicLinkTokens.email });
  if (!used) return null;

  const [user] = await db
    .insert(users)
    .values({ email: used.email })
    .onConflictDoUpdate({ target: users.email, set: { email: used.email } })
    // xmax is 0 only on a row this statement inserted: the account is new.
    .returning({ id: users.id, isNew: sql<boolean>`(xmax = 0)` });
  await db.update(magicLinkTokens).set({ userId: user.id }).where(eq(magicLinkTokens.id, used.id));
  return { userId: user.id, isNew: user.isNew };
}
