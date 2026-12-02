import { and, eq, min } from "drizzle-orm";
import { conditions, medications } from "@/db/schema";
import type { DbOrTx } from "@/lib/db";

// The stale rule lives here so the dashboard and the emergency card can never disagree about it.

/** Decision Q1: a card more than 30 days old gets the stale warning. */
export const STALE_AFTER_DAYS = 30;
const DAY = 86_400_000;

export type Freshness = { lastUpdatedAt: Date | null; isStale: boolean; staleDays: number | null };

/** Stale once lastUpdatedAt is more than 30 days ago: 29 days is fresh, 31 is stale. */
export function freshness(lastUpdatedAt: Date | null, now = new Date()): Freshness {
  if (!lastUpdatedAt) return { lastUpdatedAt, isStale: false, staleDays: null };
  const age = now.getTime() - lastUpdatedAt.getTime();
  const isStale = age > STALE_AFTER_DAYS * DAY;
  return { lastUpdatedAt, isStale, staleDays: isStale ? Math.floor(age / DAY) : null };
}

/**
 * Decision D4: the card is only as fresh as its oldest piece, so "last updated" is the oldest
 * updated_at across the active medications and the conditions. A stopped medication is history and
 * does not count. With neither on the card, it is when the card itself was last changed.
 */
export async function cardLastUpdated(
  db: DbOrTx,
  parentId: string,
  cardUpdatedAt: Date | null,
): Promise<Date | null> {
  const [[meds], [conds]] = await Promise.all([
    db
      .select({ oldest: min(medications.updatedAt) })
      .from(medications)
      .where(and(eq(medications.parentId, parentId), eq(medications.active, true))),
    db
      .select({ oldest: min(conditions.updatedAt) })
      .from(conditions)
      .where(eq(conditions.parentId, parentId)),
  ]);
  const found = [meds?.oldest, conds?.oldest].filter((d): d is Date => d instanceof Date);
  if (found.length === 0) return cardUpdatedAt;
  return new Date(Math.min(...found.map((d) => d.getTime())));
}
