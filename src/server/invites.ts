import { randomBytes, createHash } from "node:crypto";
import { auditLog, circles, memberships } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import type { inviteSchema } from "@/lib/validation/parent";
import { eq } from "drizzle-orm";
import type { z } from "zod";

export const INVITE_DAYS = 7;

/**
 * Creates an invite and returns its link, once. Invites are a link to copy and share: there is no
 * email field (S12). Step 10 builds accepting it, and the Family circle screen around it.
 */
export async function createInvite(
  parentId: string,
  actor: CurrentUser,
  invite: z.output<typeof inviteSchema>,
) {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  const token = randomBytes(32).toString("base64url");
  const db = getDb();
  return db.transaction(async (tx) => {
    const [circle] = await tx
      .select({ id: circles.id })
      .from(circles)
      .where(eq(circles.parentId, parentId));
    await tx.insert(memberships).values({
      circleId: circle.id,
      role: invite.role,
      status: "invited",
      invitedName: invite.name,
      relationship: invite.relationship ?? null,
      inviteTokenHash: createHash("sha256").update(`invite:${token}`).digest("base64url"),
      inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    });
    await tx.insert(auditLog).values({ parentId, actorUserId: actor.id, action: "invite.created" });
    return { url: new URL(`/invite/${token}`, appUrl).toString(), expiresInDays: INVITE_DAYS };
  });
}
