import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { z } from "zod";
import { circles, memberships, parents, users } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import type { inviteSchema } from "@/lib/validation/parent";
import { audit } from "./parents";

// Step 10 (Spec §4, Wires S12 + S04). An invite is a link to copy and share any way you like:
// there is no email field. Only the token's hash is stored, and the link is shown once. Resending
// gives a new link and the old one stops working; revoking stops it for good.

export const INVITE_DAYS = 7;
const DAY = 86_400_000;

export const inviteHash = (token: string) =>
  createHash("sha256").update(`invite:${token}`).digest("base64url");

function newInvite(now: Date) {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  const token = randomBytes(32).toString("base64url");
  return {
    hash: inviteHash(token),
    expiresAt: new Date(now.getTime() + INVITE_DAYS * DAY),
    inviteUrl: new URL(`/invite/${token}`, appUrl).toString(),
  };
}

/** How a person is named on screen: the name they gave, else their email. */
export const personName = (user: { displayName: string | null; email: string } | null) =>
  user ? user.displayName?.trim() || user.email : null;

/** POST /parents/:id/invites. The caller is an Admin. The link is in this answer only. */
export async function createInvite(
  parentId: string,
  actor: CurrentUser,
  invite: z.output<typeof inviteSchema>,
  now = new Date(),
) {
  const made = newInvite(now);
  return getDb().transaction(async (tx) => {
    const [circle] = await tx
      .select({ id: circles.id })
      .from(circles)
      .where(eq(circles.parentId, parentId));
    await tx.insert(memberships).values({
      circleId: circle.id,
      role: invite.role,
      status: "invited",
      invitedName: invite.name ?? null,
      relationship: invite.relationship ?? null,
      inviteTokenHash: made.hash,
      inviteExpiresAt: made.expiresAt,
      invitedByUserId: actor.id,
    });
    await audit(tx, parentId, actor.id, "invite.created");
    return { inviteUrl: made.inviteUrl, expiresInDays: INVITE_DAYS };
  });
}

/** A new link for a waiting invite; the old link stops working at once. null if not waiting. */
export async function resendInvite(
  parentId: string,
  actor: CurrentUser,
  membershipId: string,
  now = new Date(),
) {
  const made = newInvite(now);
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .update(memberships)
      .set({
        inviteTokenHash: made.hash,
        inviteExpiresAt: made.expiresAt,
        invitedByUserId: actor.id,
      })
      .where(and(eq(memberships.id, membershipId), eq(memberships.status, "invited")))
      .returning({ circleId: memberships.circleId });
    if (!row) return null;
    await audit(tx, parentId, actor.id, "invite.resent");
    return { inviteUrl: made.inviteUrl, expiresInDays: INVITE_DAYS };
  });
}

/** Someone to ask for a new link: whoever sent this one, else the first Admin. */
async function adminToAsk(db: DbOrTx, circleId: string, invitedBy: string | null) {
  if (invitedBy) {
    const [inviter] = await db
      .select({ displayName: users.displayName, email: users.email })
      .from(users)
      .where(eq(users.id, invitedBy));
    if (inviter) return personName(inviter);
  }
  const [admin] = await db
    .select({ displayName: users.displayName, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.circleId, circleId),
        eq(memberships.role, "admin"),
        eq(memberships.status, "active"),
      ),
    )
    .orderBy(asc(memberships.createdAt))
    .limit(1);
  return personName(admin ?? null);
}

/** "s•••@example.com": enough to recognise your own account, not enough to learn someone else's. */
export function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}•••@${domain}`;
}

export type InviteState =
  | { state: "invalid" }
  | { state: "ended"; why: "revoked" | "expired"; parentName: string; askName: string | null }
  | {
      state: "open";
      role: "admin" | "viewer";
      parentName: string;
      inviterName: string | null;
      /** Already an active member of this circle through another invite or as its creator. */
      alreadyMember: boolean;
    }
  | {
      state: "accepted";
      parentId: string;
      parentName: string;
      byYou: boolean;
      /** Masked, and only when someone else accepted it. */
      acceptedBy: string | null;
    };

/** What the S04 screen shows for this link, for whoever is looking (or nobody signed in). */
export async function readInvite(
  token: string,
  user: CurrentUser | null,
  now = new Date(),
): Promise<InviteState> {
  const db = getDb();
  const [invite] = await db
    .select({
      id: memberships.id,
      circleId: memberships.circleId,
      status: memberships.status,
      role: memberships.role,
      userId: memberships.userId,
      expiresAt: memberships.inviteExpiresAt,
      invitedBy: memberships.invitedByUserId,
      parentId: parents.id,
      parentName: parents.fullName,
    })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(and(eq(memberships.inviteTokenHash, inviteHash(token)), isNull(parents.deletedAt)));
  if (!invite || invite.role === "senior") return { state: "invalid" };

  if (invite.status === "active" && invite.userId) {
    const byYou = invite.userId === user?.id;
    let acceptedBy: string | null = null;
    if (!byYou && user) {
      const [other] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, invite.userId));
      acceptedBy = other ? maskEmail(other.email) : null;
    }
    return {
      state: "accepted",
      parentId: invite.parentId,
      parentName: invite.parentName,
      byYou,
      acceptedBy,
    };
  }
  const expired = !invite.expiresAt || invite.expiresAt <= now;
  if (invite.status !== "invited" || expired) {
    return {
      state: "ended",
      why: invite.status === "invited" ? "expired" : "revoked",
      parentName: invite.parentName,
      askName: await adminToAsk(db, invite.circleId, invite.invitedBy),
    };
  }
  const [inviter] = invite.invitedBy
    ? await db
        .select({ displayName: users.displayName, email: users.email })
        .from(users)
        .where(eq(users.id, invite.invitedBy))
    : [];
  const alreadyMember = user
    ? (
        await db
          .select({ id: memberships.id })
          .from(memberships)
          .where(
            and(
              eq(memberships.circleId, invite.circleId),
              eq(memberships.userId, user.id),
              eq(memberships.status, "active"),
            ),
          )
      ).length > 0
    : false;
  return {
    state: "open",
    role: invite.role,
    parentName: invite.parentName,
    inviterName: personName(inviter ?? null),
    alreadyMember,
  };
}

export type AcceptResult =
  | { ok: true; parentId: string }
  | { ok: false; state: "invalid" | "ended" | "accepted" | "member" };

/**
 * POST /invites/:token/accept, signed in. The membership becomes active for this account, with the
 * time of consent. A link already used, revoked or expired does nothing.
 */
export async function acceptInvite(
  token: string,
  user: CurrentUser,
  now = new Date(),
): Promise<AcceptResult> {
  return getDb().transaction(async (tx) => {
    const [invite] = await tx
      .select({
        id: memberships.id,
        circleId: memberships.circleId,
        status: memberships.status,
        role: memberships.role,
        userId: memberships.userId,
        expiresAt: memberships.inviteExpiresAt,
        parentId: parents.id,
      })
      .from(memberships)
      .innerJoin(circles, eq(circles.id, memberships.circleId))
      .innerJoin(parents, eq(parents.id, circles.parentId))
      .where(and(eq(memberships.inviteTokenHash, inviteHash(token)), isNull(parents.deletedAt)))
      .for("update", { of: memberships });
    if (!invite || invite.role === "senior") return { ok: false, state: "invalid" };
    if (invite.status === "active")
      return invite.userId === user.id
        ? { ok: true, parentId: invite.parentId }
        : { ok: false, state: "accepted" };
    if (invite.status !== "invited" || !invite.expiresAt || invite.expiresAt <= now)
      return { ok: false, state: "ended" };

    const [mine] = await tx
      .select({ id: memberships.id, status: memberships.status })
      .from(memberships)
      .where(
        and(
          eq(memberships.circleId, invite.circleId),
          eq(memberships.userId, user.id),
          ne(memberships.id, invite.id),
        ),
      );
    if (mine?.status === "active") return { ok: false, state: "member" };
    // A past membership (removed earlier) stays as a record, without the account on it.
    if (mine) await tx.update(memberships).set({ userId: null }).where(eq(memberships.id, mine.id));

    await tx
      .update(memberships)
      .set({ userId: user.id, status: "active", consentAt: now, inviteExpiresAt: null })
      .where(eq(memberships.id, invite.id));
    await audit(tx, invite.parentId, user.id, "invite.accepted");
    return { ok: true, parentId: invite.parentId };
  });
}
