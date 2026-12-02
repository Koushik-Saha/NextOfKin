import { and, eq } from "drizzle-orm";
import { checkins, type parents } from "@/db/schema";
import type { DbOrTx } from "@/lib/db";

export type TodayStatus =
  | { state: "not_set_up" }
  | { state: "waiting_for_first_visit" }
  | { state: "ok"; at: string }
  | { state: "pending"; due: string }
  | { state: "missed"; due: string };

type Parent = Pick<typeof parents.$inferSelect, "id" | "checkinTime" | "seniorTimezone">;

/** The senior's calendar date and clock, never the viewer's (Q7). */
export function localDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
const clock = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(date);
const timeOfDay = (hhmm: string) => {
  const [hour, minute] = hhmm.split(":").map(Number);
  return clock(new Date(Date.UTC(2000, 0, 1, hour, minute)), "UTC");
};

/**
 * Today's check-in, in words. The check-in engine (Step 11) creates the rows; until a row exists for
 * today, a configured check-in is simply pending.
 */
export async function todayStatus(
  db: DbOrTx,
  parent: Parent,
  now = new Date(),
): Promise<TodayStatus> {
  if (!parent.checkinTime) return { state: "not_set_up" };
  if (!parent.seniorTimezone) return { state: "waiting_for_first_visit" };
  const zone = parent.seniorTimezone;
  const [row] = await db
    .select()
    .from(checkins)
    .where(and(eq(checkins.parentId, parent.id), eq(checkins.localDate, localDate(now, zone))));
  if (row?.status === "ok" && row.checkedInAt)
    return { state: "ok", at: clock(row.checkedInAt, zone) };
  const due = row ? clock(row.dueAt, zone) : timeOfDay(parent.checkinTime);
  return row?.status === "missed" ? { state: "missed", due } : { state: "pending", due };
}
