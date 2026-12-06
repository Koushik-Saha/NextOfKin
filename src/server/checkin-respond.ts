import { and, eq, isNull } from "drizzle-orm";
import { checkins, parents } from "@/db/schema";
import { track } from "@/lib/analytics";
import { getDb, type DbOrTx } from "@/lib/db";
import { sendAllClear } from "./all-clear";
import { scheduleFor, scheduleZone } from "./checkins";
import { zonedClock, zonedHour } from "./zoned-time";

// Step 12: the senior says "I'm okay", by tapping I'M OK or replying OK to the morning text. The
// first answer of the day wins; any later one changes nothing and gets the same confirmation.
// Answering early counts for the day; answering after the family was told about a miss flips the
// day back to okay and sends the all-clear (Step 13), exactly once.

type Method = "link" | "sms";

async function scheduleOf(db: DbOrTx, parentId: string) {
  const [parent] = await db
    .select({
      fullName: parents.fullName,
      checkinTime: parents.checkinTime,
      graceMinutes: parents.graceMinutes,
      seniorTimezone: parents.seniorTimezone,
      setupTimezone: parents.setupTimezone,
    })
    .from(parents)
    .where(and(eq(parents.id, parentId), isNull(parents.deletedAt)));
  if (!parent) return null;
  return { parent, zoned: scheduleZone(parent) };
}

export type RespondResult =
  | { ok: true; at: Date; atLabel: string; localDate: string; first: boolean }
  | { ok: false; reason: "not_set_up" | "other_day" };

/**
 * Marks today okay. `expectedDate` is the day the page was showing: a tap kept while offline
 * overnight must not answer for the next day.
 */
export async function respondToCheckin(
  parentId: string,
  method: Method,
  now = new Date(),
  expectedDate?: string,
): Promise<RespondResult> {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const found = await scheduleOf(tx, parentId);
    if (!found?.zoned || !found.parent.checkinTime)
      return { ok: false as const, reason: "not_set_up" as const };
    const { zone } = found.zoned;
    const day = scheduleFor(now, zone, found.parent.checkinTime, found.parent.graceMinutes);
    if (expectedDate && expectedDate !== day.localDate)
      return { ok: false as const, reason: "other_day" as const };

    // Early, before the sweep has made today's row: the answer makes it.
    await tx
      .insert(checkins)
      .values({ parentId, ...day, timeZone: zone })
      .onConflictDoNothing();
    const [row] = await tx
      .select({ id: checkins.id, status: checkins.status, checkedInAt: checkins.checkedInAt })
      .from(checkins)
      .where(and(eq(checkins.parentId, parentId), eq(checkins.localDate, day.localDate)))
      .for("update");

    if (row.status === "ok" && row.checkedInAt) {
      return {
        ok: true as const,
        at: row.checkedInAt,
        atLabel: zonedClock(row.checkedInAt, zone),
        localDate: day.localDate,
        first: false,
        allClear: null,
      };
    }
    await tx
      .update(checkins)
      .set({ status: "ok", checkedInAt: now, method })
      .where(eq(checkins.id, row.id));
    return {
      ok: true as const,
      at: now,
      atLabel: zonedClock(now, zone),
      localDate: day.localDate,
      first: true,
      allClear: row.status === "missed" ? row.id : null,
    };
  });
  if (!result.ok) return result;
  // Counted once a day: a second tap or text changes nothing and is not a second answer.
  if (result.first) track("checkin_responded", { method });
  const { allClear, ...answer } = result;
  if (allClear) await sendAllClear(allClear);
  return answer;
}

export type SeniorToday =
  | { state: "not_set_up"; greeting: string }
  | {
      state: "waiting" | "grace" | "late";
      greeting: string;
      localDate: string;
    }
  | { state: "confirmed"; greeting: string; localDate: string; atLabel: string };

const timeOfDay = (hour: number) =>
  hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

/** What S16 shows right now, on the senior's own clock. */
export async function seniorToday(parentId: string, now = new Date()): Promise<SeniorToday | null> {
  const db = getDb();
  const found = await scheduleOf(db, parentId);
  if (!found) return null;
  const first = found.parent.fullName.trim().split(/\s+/)[0] ?? found.parent.fullName;
  const zone = found.zoned?.zone;
  const greeting = `${zone ? timeOfDay(zonedHour(now, zone)) : "Hello"}, ${first}`;
  if (!zone || !found.parent.checkinTime) return { state: "not_set_up", greeting };

  const day = scheduleFor(now, zone, found.parent.checkinTime, found.parent.graceMinutes);
  const [row] = await db
    .select()
    .from(checkins)
    .where(and(eq(checkins.parentId, parentId), eq(checkins.localDate, day.localDate)));
  if (row?.status === "ok" && row.checkedInAt)
    return {
      state: "confirmed",
      greeting,
      localDate: day.localDate,
      atLabel: zonedClock(row.checkedInAt, zone),
    };
  const dueAt = row?.dueAt ?? day.dueAt;
  const graceEndsAt = row?.graceEndsAt ?? day.graceEndsAt;
  const state =
    row?.status === "missed" || now >= graceEndsAt ? "late" : now >= dueAt ? "grace" : "waiting";
  return { state, greeting, localDate: day.localDate };
}
