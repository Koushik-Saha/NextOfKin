import { and, asc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { track } from "@/lib/analytics";
import { writeAudit } from "@/lib/audit";
import {
  alerts,
  checkins,
  circles,
  emergencyContacts,
  memberships,
  parents,
  pushSubscriptions,
  users,
} from "@/db/schema";
import { takeRateLimit } from "@/lib/auth/rate-limit";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { renderEmail, type EmailTone } from "@/lib/email/layout";
import { sendPush } from "@/lib/push";
import { sendSms } from "@/lib/twilio";
import { alertRoutes, type Route } from "./checkin-settings";
import { personName } from "./invites";
import { zonedClock } from "./zoned-time";

// Step 13 (decision D5, recipients per Q2): a check-in still pending when its grace window ends is
// missed, and the family is told. Admins and the emergency contacts marked to be told, never
// Viewers; each on the channels they chose, push first, then text, then email, all promptly. Every
// send is an alerts row, at most one per person, channel and kind, so a sweep that runs again
// never sends twice. The first acknowledgement stops every miss alert not yet sent.

type Kind = "miss" | "resolution" | "all_clear";
type Channel = "push" | "sms" | "email";
const CHANNEL_ORDER: Record<Channel, number> = { push: 0, sms: 1, email: 2 };

/** The S15 chips. The parent is named rather than given a pronoun the app can't know. */
export const RESOLUTIONS = ["reached_by_phone", "neighbor_checked", "false_alarm"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
export function resolutionLabel(resolution: Resolution | "checked_in_late", first: string): string {
  return {
    reached_by_phone: `Reached ${first} by phone`,
    neighbor_checked: "Neighbor checked",
    false_alarm: "False alarm — phone was off",
    checked_in_late: `${first} checked in late`,
  }[resolution];
}

const appUrl = () => {
  const url = process.env.APP_URL;
  if (!url) throw new Error("APP_URL is not set");
  return url;
};
export const alertPath = (parentId: string, checkinId: string) =>
  `/dashboard/parents/${parentId}/alerts/${checkinId}`;
const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? fullName;

/** The facts every message states (Wires S15): whose check-in, when it was due, when grace ended. */
async function factsOf(db: DbOrTx, checkinId: string) {
  const [row] = await db
    .select({
      checkinId: checkins.id,
      parentId: parents.id,
      fullName: parents.fullName,
      phone: parents.phone,
      dueAt: checkins.dueAt,
      graceEndsAt: checkins.graceEndsAt,
      checkedInAt: checkins.checkedInAt,
      timeZone: checkins.timeZone,
      seniorTimezone: parents.seniorTimezone,
      resolution: checkins.resolution,
      resolutionNote: checkins.resolutionNote,
      resolvedByUserId: checkins.resolvedByUserId,
    })
    .from(checkins)
    .innerJoin(parents, eq(parents.id, checkins.parentId))
    .where(eq(checkins.id, checkinId));
  if (!row) return null;
  const zone = row.timeZone ?? row.seniorTimezone ?? "UTC";
  return {
    ...row,
    first: firstName(row.fullName),
    due: zonedClock(row.dueAt, zone),
    graceEnded: zonedClock(row.graceEndsAt, zone),
    checkedIn: row.checkedInAt ? zonedClock(row.checkedInAt, zone) : null,
  };
}
type Facts = NonNullable<Awaited<ReturnType<typeof factsOf>>>;

/** The words of each message, plainly: facts, not alarm. `forMember` adds the link to S15. */
export function messageFor(
  kind: Kind,
  facts: Facts,
  options: { forMember: boolean; resolvedBy?: string | null; test?: boolean },
) {
  let title: string;
  let body: string;
  if (kind === "miss") {
    title = `No check-in from ${facts.first} today`;
    body = `No check-in from ${facts.first} today. Due ${facts.due}, grace ended ${facts.graceEnded}.`;
    if (!options.forMember && facts.phone) body += ` ${facts.first}’s phone: ${facts.phone}.`;
  } else if (kind === "resolution") {
    const label = facts.resolution ? resolutionLabel(facts.resolution, facts.first) : "Resolved";
    title = `${facts.first} is okay`;
    body = `Update: ${facts.first} is okay. ${options.resolvedBy ?? "The family"} marked the missed check-in resolved: ${label}.`;
    if (facts.resolutionNote) body += ` Note: ${facts.resolutionNote}`;
  } else {
    title = `All clear: ${facts.first} checked in`;
    body = `All clear: ${facts.first} checked in late, at ${facts.checkedIn}. Nothing more to do.`;
  }
  if (options.test) {
    title = `[TEST] ${title}`;
    body = `[TEST] ${body} This is only a test. Nothing is wrong.`;
  }
  const url = new URL(alertPath(facts.parentId, facts.checkinId), appUrl()).toString();
  const text = options.forMember ? `${body} ${url}` : body;
  const label: { text: string; tone: EmailTone } = options.test
    ? { text: "Test only", tone: "warning" }
    : kind === "miss"
      ? { text: "Missed check-in", tone: "alert" }
      : { text: kind === "resolution" ? "Resolved" : "All clear", tone: "success" };
  return { title, body, text, url, label };
}

/** The email form of an alert; the button to S15 only for people with an account. */
function alertEmailHtml(message: ReturnType<typeof messageFor>, withLink: boolean) {
  return renderEmail({
    preview: message.body,
    label: message.label,
    heading: message.title,
    paragraphs: [message.body],
    action: withLink ? { text: "Open the alert", url: message.url } : undefined,
  });
}

/** Writes the queued rows for these recipients; one per person, channel and kind, ever. */
async function enqueue(
  tx: DbOrTx,
  checkinId: string,
  kind: Kind,
  routes: Pick<Route, "channel" | "membershipId" | "emergencyContactId" | "name">[],
) {
  if (routes.length === 0) return;
  await tx
    .insert(alerts)
    .values(
      routes.map((route) => ({
        checkinId,
        kind,
        channel: route.channel,
        membershipId: route.membershipId ?? null,
        emergencyContactId: route.emergencyContactId ?? null,
        recipientName: route.name,
      })),
    )
    .onConflictDoNothing();
}

/** Where one alert row goes right now: a member's phone, email or devices; a contact's phone or email. */
async function addressOf(db: DbOrTx, row: typeof alerts.$inferSelect) {
  if (row.membershipId) {
    const [member] = await db
      .select({ userId: users.id, phone: users.phone, email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.id, row.membershipId));
    if (!member) return null;
    const devices =
      row.channel === "push"
        ? await db
            .select()
            .from(pushSubscriptions)
            .where(eq(pushSubscriptions.userId, member.userId))
        : [];
    return { ...member, devices, forMember: true };
  }
  if (row.emergencyContactId) {
    const [contact] = await db
      .select({ phone: emergencyContacts.phone, email: emergencyContacts.email })
      .from(emergencyContacts)
      .where(eq(emergencyContacts.id, row.emergencyContactId));
    return contact ? { ...contact, userId: null, devices: [], forMember: false } : null;
  }
  return null;
}

/**
 * Sends every queued message, push before text before email. Each row is claimed before it is
 * sent, so two sweeps at once never send it twice.
 */
export async function deliverQueued(now = new Date(), checkinId?: string): Promise<number> {
  const db = getDb();
  const queued = await db
    .select({ alert: alerts })
    .from(alerts)
    .where(
      and(eq(alerts.status, "queued"), checkinId ? eq(alerts.checkinId, checkinId) : undefined),
    )
    .orderBy(asc(alerts.createdAt), asc(alerts.id));
  queued.sort((a, b) => CHANNEL_ORDER[a.alert.channel] - CHANNEL_ORDER[b.alert.channel]);

  let sent = 0;
  for (const { alert } of queued) {
    // Claimed only while still queued: an acknowledgement, resolution or all-clear cancels the
    // miss alerts not yet sent, in its own transaction, so a cancelled one is never claimed here.
    const [claimed] = await db
      .update(alerts)
      .set({ status: "sent", sentAt: now })
      .where(and(eq(alerts.id, alert.id), eq(alerts.status, "queued")))
      .returning();
    if (!claimed) continue;
    try {
      await deliverOne(db, claimed);
      sent += 1;
    } catch (error) {
      await db
        .update(alerts)
        .set({
          status: "failed",
          error: (error instanceof Error ? error.message : String(error)).slice(0, 200),
        })
        .where(eq(alerts.id, claimed.id));
    }
  }
  return sent;
}

async function deliverOne(db: DbOrTx, alert: typeof alerts.$inferSelect) {
  const facts = await factsOf(db, alert.checkinId);
  const to = await addressOf(db, alert);
  if (!facts || !to) throw new Error("recipient no longer exists");
  const resolvedBy = facts.resolvedByUserId
    ? personName(
        (
          await db
            .select({ displayName: users.displayName, email: users.email })
            .from(users)
            .where(eq(users.id, facts.resolvedByUserId))
        )[0] ?? null,
      )
    : null;
  const message = messageFor(alert.kind, facts, { forMember: to.forMember, resolvedBy });
  await sendTo(db, alert.channel, to, message, alert.kind === "miss" ? facts : null);
}

/** One message on one channel. Push goes to every device the person turned alerts on for. */
async function sendTo(
  db: DbOrTx,
  channel: Channel,
  to: NonNullable<Awaited<ReturnType<typeof addressOf>>>,
  message: ReturnType<typeof messageFor>,
  acknowledgeable: Facts | null,
) {
  if (channel === "sms") {
    if (!to.phone) throw new Error("no phone number");
    await sendSms({ to: to.phone, body: message.text });
  } else if (channel === "email") {
    if (!to.email) throw new Error("no email address");
    await sendEmail({
      to: to.email,
      subject: message.title,
      text: message.text,
      html: alertEmailHtml(message, to.forMember),
    });
  } else {
    if (to.devices.length === 0) throw new Error("no device has alerts turned on");
    for (const device of to.devices) {
      const result = await sendPush(device, {
        title: message.title,
        body: message.body,
        url: message.url,
        tag: acknowledgeable ? `miss-${acknowledgeable.checkinId}` : undefined,
        acknowledge: acknowledgeable
          ? { checkinId: acknowledgeable.checkinId, parentId: acknowledgeable.parentId }
          : undefined,
      });
      if (result === "gone")
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
    }
  }
}

/**
 * The sweep's escalate phase: every pending day whose grace window has ended becomes missed, and
 * the family is told. Claimed with a conditional update, so each day escalates once.
 */
export async function escalateMissed(now = new Date()): Promise<number> {
  const db = getDb();
  const claimed = await db
    .update(checkins)
    .set({ status: "missed", escalatedAt: now })
    .where(
      and(
        eq(checkins.status, "pending"),
        isNull(checkins.escalatedAt),
        lte(checkins.graceEndsAt, now),
        inArray(
          checkins.parentId,
          db
            .select({ id: parents.id })
            .from(parents)
            .innerJoin(circles, eq(circles.parentId, parents.id))
            .innerJoin(memberships, eq(memberships.circleId, circles.id))
            .where(
              and(
                isNull(parents.deletedAt),
                eq(memberships.role, "senior"),
                eq(memberships.status, "active"),
              ),
            ),
        ),
      ),
    )
    .returning({ id: checkins.id, parentId: checkins.parentId });

  for (const day of claimed) {
    const routes = await alertRoutes(day.parentId);
    await db.transaction(async (tx) => {
      await enqueue(tx, day.id, "miss", routes);
      await writeAudit(tx, {
        parentId: day.parentId,
        action: "checkin.missed",
        details: { checkinId: day.id, recipients: routes.length },
      });
    });
  }
  await deliverQueued(now);
  return claimed.length;
}

/** Whoever was sent the miss alert, on the channels it reached them on. */
async function alerted(tx: DbOrTx, checkinId: string) {
  return tx
    .select({
      channel: alerts.channel,
      membershipId: alerts.membershipId,
      emergencyContactId: alerts.emergencyContactId,
      recipientName: alerts.recipientName,
    })
    .from(alerts)
    .where(
      and(eq(alerts.checkinId, checkinId), eq(alerts.kind, "miss"), eq(alerts.status, "sent")),
    );
}

async function cancelQueuedMisses(tx: DbOrTx, checkinId: string) {
  await tx
    .update(alerts)
    .set({ status: "cancelled" })
    .where(
      and(eq(alerts.checkinId, checkinId), eq(alerts.kind, "miss"), eq(alerts.status, "queued")),
    );
}

/** A missed day of this parent, or null. */
async function missedDay(tx: DbOrTx, parentId: string, checkinId: string) {
  const [day] = await tx
    .select()
    .from(checkins)
    .where(
      and(
        eq(checkins.id, checkinId),
        eq(checkins.parentId, parentId),
        isNotNull(checkins.escalatedAt),
      ),
    )
    .for("update");
  return day ?? null;
}

/** "I'm handling this": the first acknowledgement stops every miss alert not yet sent. */
export async function acknowledgeAlert(
  parentId: string,
  user: CurrentUser,
  checkinId: string,
  now = new Date(),
): Promise<"ok" | "not_found"> {
  return getDb().transaction(async (tx) => {
    const day = await missedDay(tx, parentId, checkinId);
    if (!day) return "not_found";
    if (!day.acknowledgedAt) {
      await tx
        .update(checkins)
        .set({ acknowledgedAt: now, acknowledgedByUserId: user.id })
        .where(eq(checkins.id, checkinId));
      await cancelQueuedMisses(tx, checkinId);
      await writeAudit(tx, {
        parentId,
        actorUserId: user.id,
        action: "alert.acknowledged",
        details: { checkinId },
      });
    }
    return "ok";
  });
}

/**
 * "Mark resolved": a resolution is required, a note is optional; both are stored and audit-logged
 * (Wires §4 note 5). Everyone who was alerted hears the resolution on the channels they heard the
 * miss on. Resolving also counts as acknowledging.
 */
export async function resolveAlert(
  parentId: string,
  user: CurrentUser,
  checkinId: string,
  resolution: Resolution,
  note: string | null,
  now = new Date(),
): Promise<"ok" | "not_found" | "already"> {
  const result = await getDb().transaction(async (tx) => {
    const day = await missedDay(tx, parentId, checkinId);
    if (!day) return "not_found" as const;
    if (day.resolvedAt) return "already" as const;
    await tx
      .update(checkins)
      .set({
        resolvedAt: now,
        resolvedByUserId: user.id,
        resolution,
        resolutionNote: note,
        acknowledgedAt: day.acknowledgedAt ?? now,
        acknowledgedByUserId: day.acknowledgedByUserId ?? user.id,
      })
      .where(eq(checkins.id, checkinId));
    await cancelQueuedMisses(tx, checkinId);
    await writeAudit(tx, {
      parentId,
      actorUserId: user.id,
      action: "alert.resolved",
      details: { checkinId, resolution, note },
    });
    const told = await alerted(tx, checkinId);
    await enqueue(
      tx,
      checkinId,
      "resolution",
      told.map((t) => ({
        ...t,
        membershipId: t.membershipId ?? undefined,
        emergencyContactId: t.emergencyContactId ?? undefined,
        name: t.recipientName ?? "",
      })),
    );
    return "ok" as const;
  });
  if (result === "ok") {
    track("alert_resolved");
    await deliverQueued(now, checkinId);
  }
  return result;
}

/**
 * The late check-in (Wires §4 note 6): the senior answered after the family was told. The alert
 * resolves itself as "Checked in late", and everyone who was alerted gets the all-clear on the same
 * channels, once each. Nobody closes it by hand.
 */
export async function sendAllClear(checkinId: string, now = new Date()): Promise<void> {
  const db = getDb();
  const sendNow = await db.transaction(async (tx) => {
    const [day] = await tx.select().from(checkins).where(eq(checkins.id, checkinId)).for("update");
    if (!day?.escalatedAt) return false;
    if (!day.resolvedAt) {
      await tx
        .update(checkins)
        .set({ resolvedAt: now, resolution: "checked_in_late" })
        .where(eq(checkins.id, checkinId));
      await writeAudit(tx, {
        parentId: day.parentId,
        action: "alert.checked_in_late",
        details: { checkinId },
      });
    }
    await cancelQueuedMisses(tx, checkinId);
    const told = await alerted(tx, checkinId);
    await enqueue(
      tx,
      checkinId,
      "all_clear",
      told.map((t) => ({
        ...t,
        membershipId: t.membershipId ?? undefined,
        emergencyContactId: t.emergencyContactId ?? undefined,
        name: t.recipientName ?? "",
      })),
    );
    return true;
  });
  if (sendNow) await deliverQueued(now, checkinId);
}

/**
 * S13 "Send a test alert": the whole cascade, push then text then email, to the Admin pressing it
 * and nobody else, every message marked as a test. Nothing is logged as a real alert.
 */
export async function sendTestCascade(parentId: string, actor: CurrentUser) {
  const db = getDb();
  const allowed = await takeRateLimit(db, [
    { key: `test-alert:${actor.id}`, max: 3, windowMs: 3_600_000 },
  ]);
  if (!allowed) return null;
  await writeAudit(db, { parentId, actorUserId: actor.id, action: "checkin.test_alert" });
  const [parent] = await db
    .select({ fullName: parents.fullName, phone: parents.phone, checkinTime: parents.checkinTime })
    .from(parents)
    .where(eq(parents.id, parentId));
  const [me] = await db
    .select({ phone: users.phone, email: users.email })
    .from(users)
    .where(eq(users.id, actor.id));
  const devices = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, actor.id));
  const facts: Facts = {
    checkinId: "test",
    parentId,
    fullName: parent.fullName,
    first: firstName(parent.fullName),
    phone: parent.phone,
    due: "9:00 AM",
    graceEnded: "11:00 AM",
    dueAt: new Date(),
    graceEndsAt: new Date(),
    checkedInAt: null,
    checkedIn: null,
    timeZone: null,
    seniorTimezone: null,
    resolution: null,
    resolutionNote: null,
    resolvedByUserId: null,
  };
  const message = messageFor("miss", facts, { forMember: true, test: true });
  const to = {
    userId: actor.id,
    phone: me?.phone ?? null,
    email: me?.email ?? actor.email,
    devices,
    forMember: true,
  };
  const sent = { push: 0, sms: false, email: false };
  for (const device of devices) {
    const result = await sendPush(device, {
      title: message.title,
      body: message.body,
      url: new URL("/dashboard", appUrl()).toString(),
    });
    if (result === "sent") sent.push += 1;
    else await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
  }
  if (to.phone) {
    await sendSms({ to: to.phone, body: message.body });
    sent.sms = true;
  }
  await sendEmail({
    to: to.email,
    subject: message.title,
    text: message.body,
    html: alertEmailHtml(message, false),
  });
  sent.email = true;
  return sent;
}
