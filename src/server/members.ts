import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { circles, memberships, parents, removalRequests, users } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import { personName } from "./invites";
import { audit } from "./parents";

// Step 10 (Wires S12). Access is checked against the membership on every request
// (requireMembership), so a role change or a removal takes effect on that person's very next
// request: nothing about a circle is kept in a session. The senior is never removed or re-roled
// here; they can only ask (decision Q3, Step 14).

export type Role = "admin" | "viewer";
export type ChangeResult = "ok" | "not_found" | "last_admin" | "senior";

/** GET /parents/:id/members: the people, the waiting invites, the senior, and open requests. */
export async function listMembers(parentId: string, viewerId: string, now = new Date()) {
  const db = getDb();
  const [parent] = await db
    .select({ fullName: parents.fullName, circleId: circles.id })
    .from(parents)
    .innerJoin(circles, eq(circles.parentId, parents.id))
    .where(and(eq(parents.id, parentId), isNull(parents.deletedAt)));
  if (!parent) return null;

  const rows = await db
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
      userId: memberships.userId,
      invitedName: memberships.invitedName,
      relationship: memberships.relationship,
      expiresAt: memberships.inviteExpiresAt,
      displayName: users.displayName,
      email: users.email,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .leftJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.circleId, parent.circleId),
        inArray(memberships.status, ["active", "invited"]),
      ),
    )
    .orderBy(asc(memberships.createdAt), asc(memberships.id));

  const people = rows
    .filter((row) => row.status === "active" && row.role !== "senior" && row.email)
    .map((row) => ({
      id: row.id,
      role: row.role as Role,
      name: personName({ displayName: row.displayName, email: row.email! })!,
      relationship: row.relationship,
      isYou: row.userId === viewerId,
    }));
  const invites = rows
    .filter((row) => row.status === "invited" && row.role !== "senior")
    .map((row) => ({
      id: row.id,
      role: row.role as Role,
      name: row.invitedName,
      relationship: row.relationship,
      expired: !row.expiresAt || row.expiresAt <= now,
    }));
  const seniorRow = rows.find((row) => row.role === "senior" && row.status === "active");

  const target = alias(memberships, "target");
  const targetUser = alias(users, "target_user");
  const requests = await db
    .select({
      id: removalRequests.id,
      targetId: target.id,
      targetName: targetUser.displayName,
      targetEmail: targetUser.email,
      targetInvitedName: target.invitedName,
      createdAt: removalRequests.createdAt,
    })
    .from(removalRequests)
    .innerJoin(target, eq(target.id, removalRequests.targetMembershipId))
    .leftJoin(targetUser, eq(targetUser.id, target.userId))
    .where(and(eq(removalRequests.parentId, parentId), eq(removalRequests.status, "pending")))
    .orderBy(asc(removalRequests.createdAt));

  return {
    parentName: parent.fullName,
    people,
    invites,
    senior: seniorRow ? { id: seniorRow.id, name: parent.fullName } : null,
    removalRequests: requests.map((request) => ({
      id: request.id,
      targetId: request.targetId,
      targetName:
        (request.targetEmail
          ? personName({ displayName: request.targetName, email: request.targetEmail })
          : request.targetInvitedName) ?? "someone",
    })),
  };
}
export type Circle = NonNullable<Awaited<ReturnType<typeof listMembers>>>;

/** Which parent a membership belongs to, so its routes can check the caller is that circle's Admin. */
export async function membershipParent(membershipId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ parentId: circles.parentId })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .where(eq(memberships.id, membershipId));
  return row?.parentId ?? null;
}

/**
 * The membership, locked, together with the circle's active Admins, also locked: two Admins
 * demoting each other at the same moment cannot leave the circle with none.
 */
async function lockForChange(tx: DbOrTx, parentId: string, membershipId: string) {
  const [circle] = await tx
    .select({ id: circles.id })
    .from(circles)
    .where(eq(circles.parentId, parentId));
  if (!circle) return null;
  const rows = await tx
    .select({ id: memberships.id, role: memberships.role, status: memberships.status })
    .from(memberships)
    .where(
      and(eq(memberships.circleId, circle.id), inArray(memberships.status, ["active", "invited"])),
    )
    .orderBy(asc(memberships.id))
    .for("update");
  const row = rows.find((r) => r.id === membershipId);
  if (!row) return null;
  const otherAdmins = rows.filter(
    (r) => r.id !== membershipId && r.role === "admin" && r.status === "active",
  ).length;
  return { row, otherAdmins };
}

/** PATCH /members/:id. The circle always keeps at least one active Admin. */
export async function changeRole(
  parentId: string,
  actor: CurrentUser,
  membershipId: string,
  role: Role,
): Promise<ChangeResult> {
  return getDb().transaction(async (tx) => {
    const locked = await lockForChange(tx, parentId, membershipId);
    if (!locked) return "not_found";
    const { row, otherAdmins } = locked;
    if (row.role === "senior") return "senior";
    if (row.role === role) return "ok";
    if (row.status === "active" && row.role === "admin" && otherAdmins === 0) return "last_admin";
    await tx.update(memberships).set({ role }).where(eq(memberships.id, membershipId));
    await audit(tx, parentId, actor.id, "member.role_changed");
    return "ok";
  });
}

/**
 * DELETE /members/:id: removes a person, or revokes a waiting invite (its link stops working).
 * Their access ends on their next request. Open requests to remove them are marked done.
 */
export async function removeMember(
  parentId: string,
  actor: CurrentUser,
  membershipId: string,
): Promise<ChangeResult> {
  return getDb().transaction(async (tx) => removeLocked(tx, parentId, actor, membershipId));
}

async function removeLocked(
  tx: DbOrTx,
  parentId: string,
  actor: CurrentUser,
  membershipId: string,
): Promise<ChangeResult> {
  const locked = await lockForChange(tx, parentId, membershipId);
  if (!locked) return "not_found";
  const { row, otherAdmins } = locked;
  if (row.role === "senior") return "senior";
  if (row.status === "active" && row.role === "admin" && otherAdmins === 0) return "last_admin";
  await tx
    .update(memberships)
    .set({ status: "removed", inviteExpiresAt: null })
    .where(eq(memberships.id, membershipId));
  await tx
    .update(removalRequests)
    .set({ status: "done", resolvedAt: new Date(), resolvedByUserId: actor.id })
    .where(
      and(
        eq(removalRequests.targetMembershipId, membershipId),
        eq(removalRequests.status, "pending"),
      ),
    );
  await audit(
    tx,
    parentId,
    actor.id,
    row.status === "invited" ? "invite.revoked" : "member.removed",
  );
  return "ok";
}

export type RequestResult = ChangeResult | "not_pending";

/**
 * The Admin's answer to the senior's request (decision Q3). Remove does what it asked; Dismiss
 * leaves everyone as they are. Step 14 creates the requests.
 */
export async function resolveRemovalRequest(
  parentId: string,
  actor: CurrentUser,
  requestId: string,
  decision: "remove" | "dismiss",
): Promise<RequestResult> {
  return getDb().transaction(async (tx) => {
    const [request] = await tx
      .select({ target: removalRequests.targetMembershipId, status: removalRequests.status })
      .from(removalRequests)
      .where(and(eq(removalRequests.id, requestId), eq(removalRequests.parentId, parentId)))
      .for("update");
    if (!request) return "not_found";
    if (request.status !== "pending") return "not_pending";
    if (decision === "remove") {
      const removed = await removeLocked(tx, parentId, actor, request.target);
      if (removed === "ok") await audit(tx, parentId, actor.id, "removal_request.done");
      return removed;
    }
    await tx
      .update(removalRequests)
      .set({ status: "dismissed", resolvedAt: new Date(), resolvedByUserId: actor.id })
      .where(eq(removalRequests.id, requestId));
    await audit(tx, parentId, actor.id, "removal_request.dismissed");
    return "ok";
  });
}
