import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, max } from "drizzle-orm";
import { auditLog, parents, shareLinks, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { writeAudit } from "@/lib/audit";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getEmergencyCard } from "./emergency-card";

// Step 15 (Spec §4–§5, decision Q5): a link that opens the emergency card for anyone holding it,
// such as a hospital. 30 days by default, revocable any time. The token is shown once; only its
// hash is stored. Every open through a link is written to the audit log before the card is shown.

export const SHARE_DAYS = 30;
const DAY = 86_400_000;

export const hashShareToken = (token: string) =>
  createHash("sha256").update(`share:${token}`).digest("base64url");

const appUrl = () => {
  const url = process.env.APP_URL;
  if (!url) throw new Error("APP_URL is not set");
  return url;
};

/** The zone dates are written in: the senior's, else the setup one, else UTC. */
export async function parentZone(parentId: string) {
  const [parent] = await getDb()
    .select({ senior: parents.seniorTimezone, setup: parents.setupTimezone })
    .from(parents)
    .where(eq(parents.id, parentId));
  return parent?.senior ?? parent?.setup ?? "UTC";
}

/** POST /parents/:id/share-links. The token is in this answer only. */
export async function createShareLink(
  parentId: string,
  actor: CurrentUser,
  expiresAt: Date | undefined,
  now = new Date(),
) {
  const token = randomBytes(32).toString("base64url");
  const db = getDb();
  const made = await db.transaction(async (tx) => {
    const [link] = await tx
      .insert(shareLinks)
      .values({
        parentId,
        tokenHash: hashShareToken(token),
        expiresAt: expiresAt ?? new Date(now.getTime() + SHARE_DAYS * DAY),
        createdByUserId: actor.id,
      })
      .returning({ id: shareLinks.id, expiresAt: shareLinks.expiresAt });
    await writeAudit(tx, {
      parentId,
      actorUserId: actor.id,
      action: "share.created",
      details: { shareLinkId: link.id },
    });
    return {
      id: link.id,
      token,
      url: new URL(`/share/${token}`, appUrl()).toString(),
      expiresAt: link.expiresAt,
    };
  });
  track("card_shared");
  return made;
}

/** GET /parents/:id/share-links: the links that still work, who made them, and when last opened. */
export async function listShareLinks(parentId: string, now = new Date()) {
  const db = getDb();
  return db
    .select({
      id: shareLinks.id,
      createdAt: shareLinks.createdAt,
      expiresAt: shareLinks.expiresAt,
      createdBy: users.displayName,
      createdByEmail: users.email,
      lastViewedAt: max(auditLog.createdAt),
    })
    .from(shareLinks)
    .leftJoin(users, eq(users.id, shareLinks.createdByUserId))
    .leftJoin(
      auditLog,
      and(eq(auditLog.shareLinkId, shareLinks.id), eq(auditLog.action, "share_view")),
    )
    .where(
      and(
        eq(shareLinks.parentId, parentId),
        isNull(shareLinks.revokedAt),
        gt(shareLinks.expiresAt, now),
      ),
    )
    .groupBy(shareLinks.id, users.displayName, users.email)
    .orderBy(desc(shareLinks.createdAt));
}

/** Whose link this is, so the route can check the caller is that family's Admin. */
export async function shareLinkParent(linkId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ parentId: shareLinks.parentId })
    .from(shareLinks)
    .where(eq(shareLinks.id, linkId));
  return row?.parentId ?? null;
}

/** DELETE /share-links/:id: the link stops working at once. Revoking twice changes nothing. */
export async function revokeShareLink(
  parentId: string,
  actor: CurrentUser,
  linkId: string,
  now = new Date(),
) {
  return getDb().transaction(async (tx) => {
    const [revoked] = await tx
      .update(shareLinks)
      .set({ revokedAt: now })
      .where(
        and(
          eq(shareLinks.id, linkId),
          eq(shareLinks.parentId, parentId),
          isNull(shareLinks.revokedAt),
        ),
      )
      .returning({ id: shareLinks.id });
    if (revoked)
      await writeAudit(tx, {
        parentId,
        actorUserId: actor.id,
        action: "share.revoked",
        details: { shareLinkId: linkId },
      });
    return true;
  });
}

const liveLink = (token: string, now: Date) =>
  and(
    eq(shareLinks.tokenHash, hashShareToken(token)),
    isNull(shareLinks.revokedAt),
    gt(shareLinks.expiresAt, now),
    isNull(parents.deletedAt),
  );
const looksLikeToken = (token: string) => /^[A-Za-z0-9_-]{20,100}$/.test(token);

/** Whether a link would open the card, without opening it (nothing is logged). For the proxy. */
export async function shareLinkAlive(token: string, now = new Date()): Promise<boolean> {
  if (!looksLikeToken(token)) return false;
  const [link] = await getDb()
    .select({ id: shareLinks.id })
    .from(shareLinks)
    .innerJoin(parents, eq(parents.id, shareLinks.parentId))
    .where(liveLink(token, now));
  return Boolean(link);
}

/**
 * GET /share/:token and the S05 page. Unknown, revoked and expired all answer null, the same way.
 * A live link writes its audit row (rule 6) before the card is returned, so no open goes unlogged.
 */
export async function openShareLink(token: string, now = new Date()) {
  if (!looksLikeToken(token)) return null;
  const db = getDb();
  const [link] = await db
    .select({ id: shareLinks.id, parentId: shareLinks.parentId, expiresAt: shareLinks.expiresAt })
    .from(shareLinks)
    .innerJoin(parents, eq(parents.id, shareLinks.parentId))
    .where(liveLink(token, now));
  if (!link) return null;
  await writeAudit(db, { parentId: link.parentId, shareLinkId: link.id, action: "share_view" });
  const card = await getEmergencyCard(link.parentId, now);
  if (!card) return null;
  return { card, expiresAt: link.expiresAt, timeZone: await parentZone(link.parentId) };
}

/** S14 share-link activity (Admins): the latest opens of the card through any link, newest first. */
export async function shareLinkActivity(parentId: string, limit = 20) {
  return getDb()
    .select({ id: auditLog.id, at: auditLog.createdAt })
    .from(auditLog)
    .where(and(eq(auditLog.parentId, parentId), eq(auditLog.action, "share_view")))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
}
