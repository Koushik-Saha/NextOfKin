import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import { rateLimitEvents } from "@/db/schema";
import type { Db } from "@/lib/db";
import { keyedHash } from "./crypto";

export type Limit = { key: string; max: number; windowMs: number; cooldownMs?: number };

const DAY = 24 * 3_600_000;

/**
 * Counts one request against every limit, or against none of them if any limit is reached.
 * Locks are taken per key, so simultaneous requests cannot slip past together. Pass limits in the
 * same order everywhere (email, then IP) so two requests never wait on each other.
 */
export async function takeRateLimit(db: Db, limits: Limit[], now = new Date()): Promise<boolean> {
  const keyed = limits.map((limit) => ({
    ...limit,
    keyHash: keyedHash("MAGIC_LINK_SECRET", "rate-limit", limit.key),
  }));
  return db.transaction(async (tx) => {
    for (const { keyHash, max, windowMs, cooldownMs = 0 } of keyed) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${keyHash}, 0))`);
      const recent = await tx
        .select({ createdAt: rateLimitEvents.createdAt })
        .from(rateLimitEvents)
        .where(
          and(
            eq(rateLimitEvents.keyHash, keyHash),
            gt(rateLimitEvents.createdAt, new Date(now.getTime() - windowMs)),
          ),
        )
        .orderBy(desc(rateLimitEvents.createdAt))
        .limit(max);
      if (recent.length >= max) return false;
      // Only limits with a waiting period check it. A request that took its time before another one
      // got the lock can see that newer request "in the future"; without this guard a negative gap
      // counted as "too soon", and near-simultaneous requests from one address were silently refused.
      if (
        cooldownMs > 0 &&
        recent[0] &&
        now.getTime() - recent[0].createdAt.getTime() < cooldownMs
      ) {
        return false;
      }
    }
    await tx
      .insert(rateLimitEvents)
      .values(keyed.map(({ keyHash }) => ({ keyHash, createdAt: now })));
    await tx
      .delete(rateLimitEvents)
      .where(lt(rateLimitEvents.createdAt, new Date(now.getTime() - DAY)));
    return true;
  });
}
