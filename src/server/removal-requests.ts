import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import {
  circles,
  memberships,
  parents,
  pushSubscriptions,
  removalRequests,
  users,
} from "@/db/schema";
import type { SeniorSession } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { renderEmail } from "@/lib/email/layout";
import { sendPush } from "@/lib/push";
import { zonedDate } from "./zoned-time";

// Step 14 (decision Q3, Spec §9): the senior can never remove anyone. They ask; an Admin acts (the
// S12 item, Step 10). Asking tells every Admin at once, and the answer shows on the senior's own
// page: consent changes are never silent in either direction (Wires §4 note 10).

const DAY = 86_400_000;
/** "Sarah was removed" stays on the senior's page this long after it happened. */
const RECENT_DAYS = 7;

/** How the senior sees someone: the name they know, never an email address. */
const shownName = (displayName: string | null, invitedName: string | null) =>
  displayName?.trim() || invitedName?.trim() || "A family member";
const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? fullName;

async function circleOf(db: DbOrTx, parentId: string) {
  const [row] = await db
    .select({ id: circles.id, fullName: parents.fullName, zone: parents.seniorTimezone })
    .from(circles)
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(eq(circles.parentId, parentId));
  return row ?? null;
}

/** Everyone with access, as the senior's S17 page lists them. */
export async function whoCanSee(parentId: string, now = new Date()) {
  const db = getDb();
  const circle = await circleOf(db, parentId);
  if (!circle) return null;
  const people = await db
    .select({
      membershipId: memberships.id,
      role: memberships.role,
      relationship: memberships.relationship,
      displayName: users.displayName,
      invitedName: memberships.invitedName,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.circleId, circle.id),
        eq(memberships.status, "active"),
        ne(memberships.role, "senior"),
      ),
    )
    .orderBy(asc(memberships.createdAt), asc(memberships.id));
  const requests = await db
    .select({
      target: removalRequests.targetMembershipId,
      status: removalRequests.status,
      createdAt: removalRequests.createdAt,
      resolvedAt: removalRequests.resolvedAt,
      displayName: users.displayName,
      invitedName: memberships.invitedName,
    })
    .from(removalRequests)
    .innerJoin(memberships, eq(memberships.id, removalRequests.targetMembershipId))
    .leftJoin(users, eq(users.id, memberships.userId))
    .where(eq(removalRequests.parentId, parentId))
    .orderBy(desc(removalRequests.createdAt));
  const zone = circle.zone ?? "UTC";
  const day = (moment: Date) =>
    new Date(`${zonedDate(moment, zone)}T12:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const admins = people.filter((p) => p.role === "admin").length;

  return {
    zone,
    people: people.map((person) => {
      const pending = requests.find(
        (r) => r.target === person.membershipId && r.status === "pending",
      );
      return {
        membershipId: person.membershipId,
        name: shownName(person.displayName, person.invitedName),
        relationship: person.relationship,
        canChange: person.role === "admin",
        // The last Admin can't be asked about: that would leave nobody to look after the card.
        lastAdmin: person.role === "admin" && admins === 1,
        askedOn: pending ? day(pending.createdAt) : null,
      };
    }),
    recentlyRemoved: requests
      .filter(
        (r) =>
          r.status === "done" &&
          r.resolvedAt &&
          now.getTime() - r.resolvedAt.getTime() < RECENT_DAYS * DAY,
      )
      .map((r) => shownName(r.displayName, r.invitedName)),
  };
}
export type WhoCanSee = NonNullable<Awaited<ReturnType<typeof whoCanSee>>>;

export type RequestResult = "ok" | "not_found" | "last_admin" | "duplicate";

/**
 * POST /parents/:id/removal-requests, for the senior's own circle only. Refuses a duplicate and
 * the last Admin even when the screen is bypassed, then tells every Admin.
 */
export async function createRemovalRequest(
  session: SeniorSession,
  targetMembershipId: string,
): Promise<RequestResult> {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const circle = await circleOf(tx, session.parentId);
    if (!circle) return { outcome: "not_found" as const };
    // Locked, so two requests at once can't both pass the checks below.
    const people = await tx
      .select({ id: memberships.id, role: memberships.role, userId: memberships.userId })
      .from(memberships)
      .where(
        and(
          eq(memberships.circleId, circle.id),
          eq(memberships.status, "active"),
          ne(memberships.role, "senior"),
        ),
      )
      .for("update");
    const target = people.find((p) => p.id === targetMembershipId);
    if (!target) return { outcome: "not_found" as const };
    if (target.role === "admin" && people.filter((p) => p.role === "admin").length === 1)
      return { outcome: "last_admin" as const };
    const [open] = await tx
      .select({ id: removalRequests.id })
      .from(removalRequests)
      .where(
        and(
          eq(removalRequests.targetMembershipId, targetMembershipId),
          eq(removalRequests.status, "pending"),
        ),
      );
    if (open) return { outcome: "duplicate" as const };
    await tx.insert(removalRequests).values({
      parentId: session.parentId,
      requestedByMembershipId: session.membershipId,
      targetMembershipId,
    });
    await writeAudit(tx, {
      parentId: session.parentId,
      action: "removal_request.created",
      details: { targetMembershipId },
    });
    return {
      outcome: "ok" as const,
      fullName: circle.fullName,
      admins: people.filter((p) => p.role === "admin" && p.userId).map((p) => p.userId!),
    };
  });
  if (result.outcome !== "ok") return result.outcome;

  const [target] = await db
    .select({ displayName: users.displayName, invitedName: memberships.invitedName })
    .from(memberships)
    .leftJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.id, targetMembershipId));
  await tellAdmins(
    session.parentId,
    result.admins,
    firstName(result.fullName),
    shownName(target?.displayName ?? null, target?.invitedName ?? null),
  );
  return "ok";
}

/**
 * Every Admin hears about the request: by push on each device that has alerts on, and by email
 * for an Admin with no such device, so nobody misses it. The S12 item waits for them too.
 */
async function tellAdmins(parentId: string, adminIds: string[], first: string, target: string) {
  if (adminIds.length === 0) return;
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  const db = getDb();
  const url = new URL(`/dashboard/parents/${parentId}/family`, appUrl).toString();
  const title = `${first} asked to remove ${target}`;
  const body = `${first} asked for ${target} to be removed from the family circle. ${target} keeps access until an Admin removes them. Open the family circle to remove ${target} or keep them.`;
  const devices = await db
    .select()
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, adminIds));
  for (const device of devices) {
    try {
      if ((await sendPush(device, { title, body, url })) === "gone")
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
    } catch {
      // One device failing does not stop the others; the email and S12 item still tell them.
    }
  }
  const withDevice = new Set(devices.map((d) => d.userId));
  const admins = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.id, adminIds));
  for (const admin of admins.filter((a) => !withDevice.has(a.id))) {
    await sendEmail({
      to: admin.email,
      subject: title,
      text: `${body}\n\n${url}`,
      html: renderEmail({
        preview: body,
        label: { text: "Request", tone: "info" },
        heading: title,
        paragraphs: [body],
        action: { text: "Open the family circle", url },
      }),
    }).catch(() => undefined);
  }
}

/** GET /parents/:id/removal-requests (Admins): the pending requests, oldest first. */
export async function pendingRequests(parentId: string) {
  return getDb()
    .select({
      id: removalRequests.id,
      targetMembershipId: removalRequests.targetMembershipId,
      createdAt: removalRequests.createdAt,
    })
    .from(removalRequests)
    .where(and(eq(removalRequests.parentId, parentId), eq(removalRequests.status, "pending")))
    .orderBy(asc(removalRequests.createdAt));
}
