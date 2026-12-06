import { and, count, eq, inArray, isNotNull, isNull, lte, ne, or } from "drizzle-orm";
import {
  alerts,
  allergies,
  auditLog,
  checkins,
  circles,
  conditions,
  doctors,
  documents,
  emergencyContacts,
  insurance,
  magicLinkTokens,
  medications,
  memberships,
  notificationPreferences,
  parents,
  pushSubscriptions,
  removalRequests,
  retiredSeniorLinks,
  sessions,
  shareLinks,
  users,
} from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { deleteObject, deletePrefix } from "@/lib/storage";

// Step 17 (Spec §4, decision 7): deleting is a promise, so it does exactly what the words say.
// A deleted profile disappears at once for everyone and every share link dies in the same
// transaction. 30 days later the purge erases every row and file; only a line saying that a
// profile was deleted on that date is kept.

export const PURGE_DAYS = 30;
const DAY = 86_400_000;

/** When a profile deleted at `deletedAt` is erased for good. */
export const purgeAt = (deletedAt: Date) => new Date(deletedAt.getTime() + PURGE_DAYS * DAY);

/**
 * DELETE /parents/:id. The caller has checked this Admin. Share links are revoked in the same
 * transaction as the soft delete, so a link can never outlive its profile; queued miss alerts are
 * cancelled and the senior's sessions end. The deletion is in the audit log until the purge.
 */
export async function deleteParent(parentId: string, actor: CurrentUser, now = new Date()) {
  return getDb().transaction(async (tx) => {
    const [parent] = await tx
      .update(parents)
      .set({ deletedAt: now })
      .where(and(eq(parents.id, parentId), isNull(parents.deletedAt)))
      .returning({ id: parents.id });
    if (!parent) return null;
    await tx
      .update(shareLinks)
      .set({ revokedAt: now })
      .where(and(eq(shareLinks.parentId, parentId), isNull(shareLinks.revokedAt)));
    const days = tx
      .select({ id: checkins.id })
      .from(checkins)
      .where(eq(checkins.parentId, parentId));
    await tx
      .update(alerts)
      .set({ status: "cancelled" })
      .where(and(inArray(alerts.checkinId, days), eq(alerts.status, "queued")));
    const circle = tx
      .select({ id: circles.id })
      .from(circles)
      .where(eq(circles.parentId, parentId));
    const people = tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(inArray(memberships.circleId, circle));
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(inArray(sessions.membershipId, people), isNull(sessions.revokedAt)));
    const erasedOn = purgeAt(now);
    await writeAudit(tx, {
      parentId,
      actorUserId: actor.id,
      action: "parent.deleted",
      details: { purgeAt: erasedOn.toISOString() },
    });
    return { purgeAt: erasedOn };
  });
}

/**
 * Erases one deleted profile: its files first (a failure leaves the rows to try again next run),
 * then every row, children before parents so no foreign key is ever left pointing nowhere.
 */
export async function purgeParent(parentId: string, now = new Date()) {
  const db = getDb();
  const [parent] = await db
    .select({ deletedAt: parents.deletedAt })
    .from(parents)
    .where(and(eq(parents.id, parentId), isNotNull(parents.deletedAt)));
  if (!parent?.deletedAt) return false;

  const files = await db
    .select({ key: documents.storageKey })
    .from(documents)
    .where(eq(documents.parentId, parentId));
  for (const { key } of files) await deleteObject(key);
  // Uploads that never became a document, and emailed exports, live in the same folder.
  await deletePrefix(`parents/${parentId}/`);

  await db.transaction(async (tx) => {
    const circle = tx
      .select({ id: circles.id })
      .from(circles)
      .where(eq(circles.parentId, parentId));
    const people = tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(inArray(memberships.circleId, circle));
    const contacts = tx
      .select({ id: emergencyContacts.id })
      .from(emergencyContacts)
      .where(eq(emergencyContacts.parentId, parentId));
    const days = tx
      .select({ id: checkins.id })
      .from(checkins)
      .where(eq(checkins.parentId, parentId));

    await tx.delete(alerts).where(inArray(alerts.checkinId, days));
    await tx.delete(checkins).where(eq(checkins.parentId, parentId));
    await tx.delete(removalRequests).where(eq(removalRequests.parentId, parentId));
    await tx
      .delete(notificationPreferences)
      .where(
        or(
          inArray(notificationPreferences.membershipId, people),
          inArray(notificationPreferences.emergencyContactId, contacts),
        ),
      );
    await tx.delete(sessions).where(inArray(sessions.membershipId, people));
    await tx.delete(retiredSeniorLinks).where(inArray(retiredSeniorLinks.membershipId, people));
    await tx.delete(medications).where(eq(medications.parentId, parentId));
    await tx.delete(allergies).where(eq(allergies.parentId, parentId));
    await tx.delete(conditions).where(eq(conditions.parentId, parentId));
    await tx.delete(doctors).where(eq(doctors.parentId, parentId));
    await tx.delete(insurance).where(eq(insurance.parentId, parentId));
    await tx.delete(emergencyContacts).where(eq(emergencyContacts.parentId, parentId));
    await tx.delete(auditLog).where(eq(auditLog.parentId, parentId));
    await tx.delete(shareLinks).where(eq(shareLinks.parentId, parentId));
    await tx.update(parents).set({ photoDocumentId: null }).where(eq(parents.id, parentId));
    await tx.delete(documents).where(eq(documents.parentId, parentId));
    await tx.delete(memberships).where(inArray(memberships.circleId, circle));
    await tx.delete(circles).where(eq(circles.parentId, parentId));
    await tx.delete(parents).where(eq(parents.id, parentId));
    // Decision 7: the one line that outlives the purge. No name, no id: only the dates.
    await writeAudit(tx, {
      parentId: null,
      action: "profile.deleted",
      details: {
        deletedOn: parent.deletedAt!.toISOString().slice(0, 10),
        purgedOn: now.toISOString().slice(0, 10),
      },
    });
  });
  return true;
}

/** The sweep's purge phase: every profile whose 30 days are up. Safe to run every minute. */
export async function purgeDeletedParents(now = new Date()) {
  const due = await getDb()
    .select({ id: parents.id })
    .from(parents)
    .where(lte(parents.deletedAt, new Date(now.getTime() - PURGE_DAYS * DAY)));
  let purged = 0;
  for (const { id } of due) if (await purgeParent(id, now)) purged += 1;
  return purged;
}

/** The live profiles this person alone runs: they must hand them over or delete them first. */
export async function onlyAdminOf(userId: string): Promise<string[]> {
  const db = getDb();
  const mine = await db
    .select({ circleId: memberships.circleId, name: parents.fullName })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.role, "admin"),
        eq(memberships.status, "active"),
        isNull(parents.deletedAt),
      ),
    );
  const alone: string[] = [];
  for (const { circleId, name } of mine) {
    const [others] = await db
      .select({ n: count() })
      .from(memberships)
      .where(
        and(
          eq(memberships.circleId, circleId),
          eq(memberships.role, "admin"),
          eq(memberships.status, "active"),
          ne(memberships.userId, userId),
        ),
      );
    if (others.n === 0) alone.push(name);
  }
  return alone;
}

/** The refusal, in plain words, naming each profile. */
export function lastAdminMessage(names: string[]) {
  const list = names.length === 1 ? `${names[0]}’s profile` : `these profiles: ${names.join(", ")}`;
  return `You’re the only Admin for ${list}. Make someone else an Admin, or delete the profile, before you delete your account.`;
}

/**
 * DELETE /account. Refused while this person is the last Admin of a live profile. Otherwise their
 * memberships, sessions, push devices, sign-in links and user row go. What they did stays in each
 * family's log as "someone", because the log's actor is cleared, not the entry.
 */
export async function deleteAccount(user: CurrentUser) {
  const alone = await onlyAdminOf(user.id);
  if (alone.length) return { refused: lastAdminMessage(alone) } as const;
  await getDb().transaction(async (tx) => {
    const mine = await tx
      .select({ id: memberships.id, parentId: circles.parentId, status: memberships.status })
      .from(memberships)
      .innerJoin(circles, eq(circles.id, memberships.circleId))
      .where(eq(memberships.userId, user.id));
    const ids = mine.map((row) => row.id);
    if (ids.length) {
      // A request to remove this person has nothing left to point at.
      await tx.delete(removalRequests).where(inArray(removalRequests.targetMembershipId, ids));
      await tx.delete(memberships).where(inArray(memberships.id, ids));
    }
    for (const row of mine)
      if (row.status === "active")
        await writeAudit(tx, { parentId: row.parentId, action: "member.account_deleted" });
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id));
    await tx
      .delete(magicLinkTokens)
      .where(or(eq(magicLinkTokens.userId, user.id), eq(magicLinkTokens.email, user.email)));
    await tx.delete(users).where(eq(users.id, user.id));
  });
  return { refused: null } as const;
}
