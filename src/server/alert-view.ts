import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { alerts, checkins, emergencyContacts, parents, users } from "@/db/schema";
import { getDb, type DbOrTx } from "@/lib/db";
import { zonedClock } from "./zoned-time";

// Step 13: what the family sees of a missed check-in — the S06 banner and the S15 alert view.
// Read-only; the changes are in ./escalation.

const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? fullName;
const nameOf = (user: { displayName: string | null; email: string } | undefined) =>
  user ? user.displayName?.trim() || user.email : null;

/** The missed check-in nobody has resolved yet, for the dashboard banner, or null. */
export async function openAlertOf(db: DbOrTx, parentId: string) {
  const [day] = await db
    .select({
      checkinId: checkins.id,
      dueAt: checkins.dueAt,
      graceEndsAt: checkins.graceEndsAt,
      timeZone: checkins.timeZone,
      acknowledgedAt: checkins.acknowledgedAt,
      ackName: users.displayName,
      ackEmail: users.email,
    })
    .from(checkins)
    .leftJoin(users, eq(users.id, checkins.acknowledgedByUserId))
    .where(
      and(
        eq(checkins.parentId, parentId),
        isNotNull(checkins.escalatedAt),
        isNull(checkins.resolvedAt),
      ),
    )
    .orderBy(desc(checkins.localDate))
    .limit(1);
  if (!day) return null;
  const zone = day.timeZone ?? "UTC";
  return {
    checkinId: day.checkinId,
    due: zonedClock(day.dueAt, zone),
    graceEnded: zonedClock(day.graceEndsAt, zone),
    handledBy: day.acknowledgedAt
      ? nameOf(day.ackEmail ? { displayName: day.ackName, email: day.ackEmail } : undefined)
      : null,
  };
}
export type OpenAlert = NonNullable<Awaited<ReturnType<typeof openAlertOf>>>;

const CHANNEL_WORDS = { push: "phone alert", sms: "text", email: "email" } as const;

/** S15: one missed check-in, as the person looking at it sees it. null if it isn't one. */
export async function getAlertView(parentId: string, checkinId: string, viewerId: string) {
  const db = getDb();
  const [day] = await db
    .select({
      checkin: checkins,
      fullName: parents.fullName,
      phone: parents.phone,
    })
    .from(checkins)
    .innerJoin(parents, eq(parents.id, checkins.parentId))
    .where(
      and(
        eq(checkins.id, checkinId),
        eq(checkins.parentId, parentId),
        isNotNull(checkins.escalatedAt),
        isNull(parents.deletedAt),
      ),
    );
  if (!day) return null;
  const c = day.checkin;
  const zone = c.timeZone ?? "UTC";
  const person = async (id: string | null) =>
    id
      ? nameOf(
          (
            await db
              .select({ displayName: users.displayName, email: users.email })
              .from(users)
              .where(eq(users.id, id))
          )[0],
        )
      : null;

  const [firstContact] = await db
    .select({
      name: emergencyContacts.name,
      relationship: emergencyContacts.relationship,
      phone: emergencyContacts.phone,
    })
    .from(emergencyContacts)
    .where(eq(emergencyContacts.parentId, parentId))
    .orderBy(asc(emergencyContacts.callOrder))
    .limit(1);

  // "Who else was told": the miss alerts that went out, one line per person.
  const sent = await db
    .select({
      name: alerts.recipientName,
      channel: alerts.channel,
      sentAt: alerts.sentAt,
      key: alerts.membershipId,
      contact: alerts.emergencyContactId,
    })
    .from(alerts)
    .where(and(eq(alerts.checkinId, checkinId), eq(alerts.kind, "miss"), eq(alerts.status, "sent")))
    .orderBy(asc(alerts.sentAt));
  const told = new Map<string, { name: string; channels: string[]; at: string }>();
  for (const row of sent) {
    const key = row.key ?? row.contact ?? row.name ?? "";
    const entry = told.get(key) ?? {
      name: row.name ?? "Someone",
      channels: [],
      at: row.sentAt ? zonedClock(row.sentAt, zone) : "",
    };
    entry.channels.push(CHANNEL_WORDS[row.channel]);
    told.set(key, entry);
  }

  return {
    parentId,
    checkinId,
    first: firstName(day.fullName),
    fullName: day.fullName,
    phone: day.phone,
    due: zonedClock(c.dueAt, zone),
    graceEnded: zonedClock(c.graceEndsAt, zone),
    acknowledged: c.acknowledgedAt
      ? {
          name: (await person(c.acknowledgedByUserId)) ?? "Someone",
          at: zonedClock(c.acknowledgedAt, zone),
          isYou: c.acknowledgedByUserId === viewerId,
        }
      : null,
    resolved: c.resolvedAt
      ? {
          resolution: c.resolution,
          note: c.resolutionNote,
          by: await person(c.resolvedByUserId),
          at: zonedClock(c.resolvedAt, zone),
        }
      : null,
    checkedInLateAt:
      c.resolution === "checked_in_late" && c.checkedInAt ? zonedClock(c.checkedInAt, zone) : null,
    firstContact: firstContact ?? null,
    told: [...told.values()],
  };
}
export type AlertView = NonNullable<Awaited<ReturnType<typeof getAlertView>>>;
