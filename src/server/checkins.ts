import { and, asc, eq, gt, gte, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { auditLog, checkins, circles, memberships, parents } from "@/db/schema";
import { newDayLink } from "@/lib/auth/senior-keys";
import { getDb, type DbOrTx } from "@/lib/db";
import { sendSms } from "@/lib/twilio";
import { nextDate, zonedDate, zonedHour, zonedMoment } from "./zoned-time";

// Step 11: the timing core. Every phase is safe to run every minute, as often as anyone likes:
//  - one row per parent per local day, by UNIQUE(parent_id, local_date);
//  - one morning text per row, claimed by setting prompt_sent_at before it is sent.
// Times follow the senior's own time zone (Q7). Until their device has reported one, the zone the
// check-in was set up in is used, and each day that happens is written to the audit log. With
// neither, nothing is scheduled: no time zone is ever assumed.

const MINUTE = 60_000;
/** A text that fails is tried again on the next sweeps, this many times in all. */
export const PROMPT_ATTEMPTS = 3;

type Zoned = { seniorTimezone: string | null; setupTimezone: string | null };

/** The zone this parent's days are worked out in, and whether it is only the setup fallback. */
export function scheduleZone(parent: Zoned): { zone: string; assumed: boolean } | null {
  if (parent.seniorTimezone) return { zone: parent.seniorTimezone, assumed: false };
  if (parent.setupTimezone) return { zone: parent.setupTimezone, assumed: true };
  return null;
}

/** Today's due time and the end of its grace window, on the senior's calendar. */
export function scheduleFor(
  now: Date,
  zone: string,
  checkinTime: string,
  graceMinutes: number,
): { localDate: string; dueAt: Date; graceEndsAt: Date } {
  const localDate = zonedDate(now, zone);
  const dueAt = zonedMoment(localDate, checkinTime.slice(0, 5), zone);
  return { localDate, dueAt, graceEndsAt: new Date(dueAt.getTime() + graceMinutes * MINUTE) };
}

/** Parents whose check-in is set up, who are not deleted, and whose senior is still in the circle. */
const scheduled = and(
  isNotNull(parents.checkinTime),
  isNull(parents.deletedAt),
  eq(memberships.role, "senior"),
  eq(memberships.status, "active"),
);

/**
 * Phase 1: today's row for every parent with a check-in time. A day whose grace window has already
 * ended when it is first seen (the check-in was only just set up, say) is left alone rather than
 * created already missed.
 */
export async function createTodaysCheckins(now = new Date()): Promise<number> {
  const db = getDb();
  const due = await db
    .select({
      id: parents.id,
      checkinTime: parents.checkinTime,
      graceMinutes: parents.graceMinutes,
      seniorTimezone: parents.seniorTimezone,
      setupTimezone: parents.setupTimezone,
    })
    .from(parents)
    .innerJoin(circles, eq(circles.parentId, parents.id))
    .innerJoin(memberships, eq(memberships.circleId, circles.id))
    .where(scheduled);

  let created = 0;
  for (const parent of due) {
    const zoned = scheduleZone(parent);
    if (!zoned || !parent.checkinTime) continue;
    const day = scheduleFor(now, zoned.zone, parent.checkinTime, parent.graceMinutes);
    if (now >= day.graceEndsAt) continue;
    const inserted = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(checkins)
        .values({ parentId: parent.id, ...day, timeZone: zoned.zone })
        .onConflictDoNothing()
        .returning({ id: checkins.id });
      if (row && zoned.assumed) {
        await tx.insert(auditLog).values({
          parentId: parent.id,
          action: "checkin.timezone_assumed",
          details: { timeZone: zoned.zone, localDate: day.localDate },
        });
      }
      return Boolean(row);
    });
    if (inserted) created += 1;
  }
  return created;
}

/**
 * When the check-in time or grace changes, today's row follows, if its text has not gone out yet.
 * A day already prompted, answered or missed keeps the times it was run with.
 */
export async function rescheduleToday(tx: DbOrTx, parentId: string, now = new Date()) {
  const [parent] = await tx
    .select({
      checkinTime: parents.checkinTime,
      graceMinutes: parents.graceMinutes,
      seniorTimezone: parents.seniorTimezone,
      setupTimezone: parents.setupTimezone,
    })
    .from(parents)
    .where(eq(parents.id, parentId));
  const zoned = parent && scheduleZone(parent);
  if (!zoned) return;
  const today = zonedDate(now, zoned.zone);
  const open = and(
    eq(checkins.parentId, parentId),
    eq(checkins.localDate, today),
    eq(checkins.status, "pending"),
    isNull(checkins.promptSentAt),
  );
  if (!parent.checkinTime) {
    await tx.delete(checkins).where(open);
    return;
  }
  const day = scheduleFor(now, zoned.zone, parent.checkinTime, parent.graceMinutes);
  await tx
    .update(checkins)
    .set({ dueAt: day.dueAt, graceEndsAt: day.graceEndsAt, timeZone: zoned.zone })
    .where(open);
}

const greeting = (hour: number) =>
  hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? fullName;

/** The words of the morning text (Wires S16 prompt). */
export function promptText(fullName: string, hour: number, link: string): string {
  return `${greeting(hour)} ${firstName(fullName)} — tap to tell your family you’re okay: ${link}`;
}

/**
 * Phase 2: at the check-in time, the text with that day's one-day link. Each row is claimed by
 * setting prompt_sent_at before sending, so overlapping sweeps can never both send it. A failed
 * send gives the claim back, to be tried again, up to PROMPT_ATTEMPTS times.
 */
export async function sendDuePrompts(now = new Date()): Promise<number> {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  const db = getDb();
  const due = await db
    .select({
      id: checkins.id,
      localDate: checkins.localDate,
      timeZone: checkins.timeZone,
      fullName: parents.fullName,
      phone: parents.phone,
    })
    .from(checkins)
    .innerJoin(parents, eq(parents.id, checkins.parentId))
    .innerJoin(circles, eq(circles.parentId, parents.id))
    .innerJoin(memberships, eq(memberships.circleId, circles.id))
    .where(
      and(
        scheduled,
        eq(parents.smsPromptEnabled, true),
        isNotNull(parents.phone),
        isNotNull(checkins.timeZone),
        eq(checkins.status, "pending"),
        isNull(checkins.promptSentAt),
        lt(checkins.promptAttempts, PROMPT_ATTEMPTS),
        lte(checkins.dueAt, now),
        gt(checkins.graceEndsAt, now),
      ),
    )
    .orderBy(asc(checkins.dueAt));

  let sent = 0;
  for (const row of due) {
    const zone = row.timeZone!;
    const link = newDayLink();
    // The link works until the end of that day on the senior's calendar.
    const expiresAt = zonedMoment(nextDate(row.localDate), "00:00", zone);
    const [claimed] = await db
      .update(checkins)
      .set({
        promptSentAt: now,
        promptTokenHash: link.tokenHash,
        promptLinkExpiresAt: expiresAt,
        promptAttempts: sql`${checkins.promptAttempts} + 1`,
        promptError: null,
      })
      .where(and(eq(checkins.id, row.id), isNull(checkins.promptSentAt)))
      .returning({ id: checkins.id });
    if (!claimed) continue;
    const url = new URL(`/senior/d/${link.token}`, appUrl).toString();
    try {
      await sendSms({ to: row.phone!, body: promptText(row.fullName, zonedHour(now, zone), url) });
      sent += 1;
    } catch (error) {
      await db
        .update(checkins)
        .set({
          promptSentAt: null,
          promptTokenHash: null,
          promptLinkExpiresAt: null,
          promptError: (error instanceof Error ? error.message : String(error)).slice(0, 200),
        })
        .where(eq(checkins.id, row.id));
    }
  }
  return sent;
}

/**
 * Phase 3: telling the family about a missed check-in. That is Step 13's cascade (decision D5);
 * until it lands this does nothing, so the sweep never pretends to have told anyone.
 */
export async function escalateMissed(): Promise<number> {
  // TODO(Step 13): the miss escalation cascade.
  return 0;
}

/** GET /parents/:id/checkins?from&to: the days in this range, oldest first (Spec §4). */
export async function listCheckins(parentId: string, from: string, to: string) {
  return getDb()
    .select({
      localDate: checkins.localDate,
      status: checkins.status,
      dueAt: checkins.dueAt,
      graceEndsAt: checkins.graceEndsAt,
      checkedInAt: checkins.checkedInAt,
      method: checkins.method,
      promptSentAt: checkins.promptSentAt,
      resolvedAt: checkins.resolvedAt,
      resolution: checkins.resolution,
    })
    .from(checkins)
    .where(
      and(
        eq(checkins.parentId, parentId),
        gte(checkins.localDate, from),
        lte(checkins.localDate, to),
      ),
    )
    .orderBy(asc(checkins.localDate));
}
