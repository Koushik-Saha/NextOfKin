import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { z } from "zod";
import {
  circles,
  emergencyContacts,
  memberships,
  notificationPreferences,
  parents,
  pushSubscriptions,
  users,
} from "@/db/schema";
import { takeRateLimit } from "@/lib/auth/rate-limit";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { sendSms } from "@/lib/twilio";
import type { checkinSettingsSchema, preferenceSchema } from "@/lib/validation/checkin";
import { rescheduleToday } from "./checkins";
import { personName } from "./invites";
import { audit } from "./parents";

// S13 (Step 11, decision D7: notification preferences live here). Who is told about a missed
// check-in is data: notification_preferences rows per recipient and channel, plus each emergency
// contact's own master switch, plus the parent's miss-alerts switch. A channel with no row is on.
// Viewers are never told (decision 3).

export const MEMBER_CHANNELS = ["push", "sms", "email"] as const;
export const CONTACT_CHANNELS = ["sms", "email"] as const;
type Channel = (typeof MEMBER_CHANNELS)[number];

export type Routing = Awaited<ReturnType<typeof loadRouting>>;
export type Route = {
  channel: Channel;
  to: string;
  membershipId?: string;
  emergencyContactId?: string;
  name: string;
};

/** Everything that decides who hears about a missed check-in, read in one place. */
export async function loadRouting(db: DbOrTx, parentId: string) {
  const [parent] = await db
    .select({ missAlertsEnabled: parents.missAlertsEnabled, circleId: circles.id })
    .from(parents)
    .innerJoin(circles, eq(circles.parentId, parents.id))
    .where(eq(parents.id, parentId));
  if (!parent) return null;
  const adminRows = await db
    .select({
      membershipId: memberships.id,
      userId: users.id,
      displayName: users.displayName,
      email: users.email,
      phone: users.phone,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.circleId, parent.circleId),
        eq(memberships.role, "admin"),
        eq(memberships.status, "active"),
      ),
    )
    .orderBy(asc(memberships.createdAt), asc(memberships.id));
  const contactRows = await db
    .select({
      id: emergencyContacts.id,
      name: emergencyContacts.name,
      relationship: emergencyContacts.relationship,
      phone: emergencyContacts.phone,
      email: emergencyContacts.email,
      notifyOnMiss: emergencyContacts.notifyOnMiss,
    })
    .from(emergencyContacts)
    .where(eq(emergencyContacts.parentId, parentId))
    .orderBy(asc(emergencyContacts.callOrder));
  const memberIds = adminRows.map((a) => a.membershipId);
  const contactIds = contactRows.map((c) => c.id);
  const userIds = adminRows.map((a) => a.userId);
  const owners = [
    ...(memberIds.length ? [inArray(notificationPreferences.membershipId, memberIds)] : []),
    ...(contactIds.length ? [inArray(notificationPreferences.emergencyContactId, contactIds)] : []),
  ];
  const prefs = owners.length
    ? await db
        .select()
        .from(notificationPreferences)
        .where(or(...owners))
    : [];
  const pushers = new Set(
    userIds.length
      ? (
          await db
            .select({ userId: pushSubscriptions.userId })
            .from(pushSubscriptions)
            .where(inArray(pushSubscriptions.userId, userIds))
        ).map((p) => p.userId)
      : [],
  );
  const pref = (key: "membershipId" | "emergencyContactId", id: string, channel: Channel) =>
    prefs.find((p) => p[key] === id && p.channel === channel)?.enabled ?? true;

  return {
    missAlertsEnabled: parent.missAlertsEnabled,
    admins: adminRows.map((admin) => ({
      membershipId: admin.membershipId,
      userId: admin.userId,
      name: personName(admin)!,
      email: admin.email,
      phone: admin.phone,
      hasPush: pushers.has(admin.userId),
      channels: {
        push: pref("membershipId", admin.membershipId, "push"),
        sms: pref("membershipId", admin.membershipId, "sms"),
        email: pref("membershipId", admin.membershipId, "email"),
      },
    })),
    contacts: contactRows.map((contact) => ({
      ...contact,
      channels: {
        sms: pref("emergencyContactId", contact.id, "sms"),
        email: pref("emergencyContactId", contact.id, "email"),
      },
    })),
  };
}

/**
 * Who would really be told, and how: a switched-on channel counts only when it can reach them (a
 * phone for texts, an email address, a device that turned on alerts for push).
 */
export function routesOf(routing: NonNullable<Routing>): Route[] {
  if (!routing.missAlertsEnabled) return [];
  const routes: Route[] = [];
  for (const admin of routing.admins) {
    const base = { membershipId: admin.membershipId, name: admin.name };
    if (admin.channels.push && admin.hasPush)
      routes.push({ ...base, channel: "push", to: admin.userId });
    if (admin.channels.sms && admin.phone)
      routes.push({ ...base, channel: "sms", to: admin.phone });
    if (admin.channels.email) routes.push({ ...base, channel: "email", to: admin.email });
  }
  for (const contact of routing.contacts) {
    if (!contact.notifyOnMiss) continue;
    const base = { emergencyContactId: contact.id, name: contact.name };
    if (contact.channels.sms) routes.push({ ...base, channel: "sms", to: contact.phone });
    if (contact.channels.email && contact.email)
      routes.push({ ...base, channel: "email", to: contact.email });
  }
  return routes;
}

/** For Step 13's cascade: every way to reach someone about this parent's missed check-in. */
export async function alertRoutes(parentId: string): Promise<Route[]> {
  const routing = await loadRouting(getDb(), parentId);
  return routing ? routesOf(routing) : [];
}

/** Thrown inside a transaction to undo a change that would leave nobody to be told. */
class NeedsConfirm extends Error {}

/** Undoes the change when it switched something off and now nobody would be told, unless confirmed. */
async function guardNoAlerts(tx: DbOrTx, parentId: string, turnsOff: boolean, confirmed: boolean) {
  if (!turnsOff || confirmed) return;
  const routing = await loadRouting(tx, parentId);
  if (routing && routesOf(routing).length === 0) throw new NeedsConfirm();
}

async function confirmable(run: () => Promise<void>): Promise<"ok" | "confirm_needed"> {
  try {
    await run();
    return "ok";
  } catch (error) {
    if (error instanceof NeedsConfirm) return "confirm_needed";
    throw error;
  }
}

/** S13 for the screen: the schedule, the parent's zones, and the alert matrix. */
export async function getCheckinSettings(parentId: string, viewerId: string) {
  const db = getDb();
  const [parent] = await db
    .select({
      fullName: parents.fullName,
      phone: parents.phone,
      checkinTime: parents.checkinTime,
      graceMinutes: parents.graceMinutes,
      smsPromptEnabled: parents.smsPromptEnabled,
      missAlertsEnabled: parents.missAlertsEnabled,
      seniorTimezone: parents.seniorTimezone,
      setupTimezone: parents.setupTimezone,
    })
    .from(parents)
    .where(eq(parents.id, parentId));
  const routing = await loadRouting(db, parentId);
  if (!parent || !routing) return null;
  return {
    ...parent,
    checkinTime: parent.checkinTime?.slice(0, 5) ?? null,
    admins: routing.admins.map(({ userId, ...admin }) => ({
      ...admin,
      isYou: userId === viewerId,
    })),
    contacts: routing.contacts,
  };
}
export type CheckinSettings = NonNullable<Awaited<ReturnType<typeof getCheckinSettings>>>;

/** PATCH /parents/:id/checkin-settings: one control at a time; audit-logged. */
export async function updateCheckinSettings(
  parentId: string,
  actor: CurrentUser,
  patch: z.output<typeof checkinSettingsSchema>,
) {
  const { browserTimezone, confirmNoAlerts, ...fields } = patch;
  return confirmable(() =>
    getDb().transaction(async (tx) => {
      const [current] = await tx
        .select({ setupTimezone: parents.setupTimezone })
        .from(parents)
        .where(eq(parents.id, parentId))
        .for("update");
      const set: Partial<typeof parents.$inferInsert> = { ...fields };
      if (browserTimezone && !current?.setupTimezone) set.setupTimezone = browserTimezone;
      if (Object.keys(set).length === 0) return;
      await tx.update(parents).set(set).where(eq(parents.id, parentId));
      await guardNoAlerts(
        tx,
        parentId,
        fields.missAlertsEnabled === false,
        Boolean(confirmNoAlerts),
      );
      if (fields.checkinTime !== undefined || fields.graceMinutes !== undefined)
        await rescheduleToday(tx, parentId);
      if (Object.keys(fields).length > 0)
        await audit(tx, parentId, actor.id, "checkin.settings_changed");
    }),
  );
}

export type PreferenceResult = "ok" | "not_found" | "invalid" | "confirm_needed";

/** PUT /parents/:id/notification-preferences: one switch in the alert matrix. */
export async function setPreference(
  parentId: string,
  actor: CurrentUser,
  input: z.output<typeof preferenceSchema>,
): Promise<PreferenceResult> {
  const { target, id, channel, enabled } = input;
  if (target === "member" && channel === "master") return "invalid";
  if (target === "contact" && channel === "push") return "invalid";
  let found = true;
  const result = await confirmable(() =>
    getDb().transaction(async (tx) => {
      if (target === "contact") {
        const [contact] = await tx
          .select({ id: emergencyContacts.id })
          .from(emergencyContacts)
          .where(and(eq(emergencyContacts.id, id), eq(emergencyContacts.parentId, parentId)));
        if (!contact) return void (found = false);
        if (channel === "master") {
          await tx
            .update(emergencyContacts)
            .set({ notifyOnMiss: enabled })
            .where(eq(emergencyContacts.id, id));
        } else {
          await tx
            .insert(notificationPreferences)
            .values({ emergencyContactId: id, channel, enabled })
            .onConflictDoUpdate({
              target: [notificationPreferences.emergencyContactId, notificationPreferences.channel],
              set: { enabled, updatedAt: new Date() },
            });
        }
      } else {
        // Only this circle's active Admins have alert channels.
        const [member] = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .innerJoin(circles, eq(circles.id, memberships.circleId))
          .where(
            and(
              eq(memberships.id, id),
              eq(circles.parentId, parentId),
              eq(memberships.role, "admin"),
              eq(memberships.status, "active"),
            ),
          );
        if (!member) return void (found = false);
        await tx
          .insert(notificationPreferences)
          .values({ membershipId: id, channel: channel as Channel, enabled })
          .onConflictDoUpdate({
            target: [notificationPreferences.membershipId, notificationPreferences.channel],
            set: { enabled, updatedAt: new Date() },
          });
      }
      await guardNoAlerts(tx, parentId, !enabled, Boolean(input.confirmNoAlerts));
      await audit(tx, parentId, actor.id, "checkin.alerts_changed");
    }),
  );
  return found ? result : "not_found";
}

/**
 * "Send a test alert" (S13): a text and an email to the Admin pressing it, and nobody else, each
 * plainly marked as a test. TODO(Step 13): send the full cascade to the Admin's own devices.
 */
export async function sendTestAlert(parentId: string, actor: CurrentUser) {
  const db = getDb();
  const allowed = await takeRateLimit(db, [
    { key: `test-alert:${actor.id}`, max: 3, windowMs: 3_600_000 },
  ]);
  if (!allowed) return null;
  const [parent] = await db
    .select({ fullName: parents.fullName })
    .from(parents)
    .where(eq(parents.id, parentId));
  const [me] = await db.select({ phone: users.phone }).from(users).where(eq(users.id, actor.id));
  const first = parent.fullName.trim().split(/\s+/)[0];
  const line = `This is only a test. If ${first} missed a check-in, you would get an alert like this one. Nothing is wrong.`;
  const sent = { sms: false, email: false };
  if (me?.phone) {
    await sendSms({ to: me.phone, body: `[TEST] NextOfKin: ${line}` });
    sent.sms = true;
  }
  await sendEmail({
    to: actor.email,
    subject: `[TEST] Check-in alert for ${first}`,
    text: `[TEST]\n\n${line}`,
    html: `<p><strong>[TEST]</strong></p><p>${escapeHtml(line)}</p>`,
  });
  sent.email = true;
  await audit(db, parentId, actor.id, "checkin.test_alert");
  return sent;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The Admin's own number for alert texts, from S13. null removes it. */
export async function setOwnPhone(user: CurrentUser, phone: string | null) {
  await getDb().update(users).set({ phone }).where(eq(users.id, user.id));
}
