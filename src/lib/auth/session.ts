import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { circles, memberRole, memberships, parents, sessions, users } from "@/db/schema";
import { getDb, type DbOrTx } from "@/lib/db";
import { keyedHash, safeEqual } from "./crypto";
import { HttpError } from "./http";
import { safeNextPath } from "./next-path";

export const SESSION_COOKIE = "nextofkin_session";
const DAY = 24 * 3_600_000;
const SESSION_MS = 30 * DAY;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// The sessions row decides when a session ends: 30 days after it was last used. The cookie only has
// to outlive that. Pages cannot set cookies while rendering, so a 30-day cookie could not slide.
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;
const COOKIE_SECONDS = (400 * DAY) / 1000;

export type CurrentUser = { id: string; email: string; displayName: string | null };
export type Role = (typeof memberRole.enumValues)[number];
// The senior comes in through their own link and never through an account, so they rank below all.
const rank: Record<Role, number> = { senior: 0, viewer: 1, admin: 2 };

const sign = (sessionId: string) => keyedHash("SESSION_SECRET", "session", sessionId);

/** The session id inside a cookie value, or null if the signature does not match. */
function readSessionId(value: string | undefined): string | null {
  const [id = "", signature = "", extra] = value?.split(".") ?? [];
  if (extra !== undefined || !UUID.test(id)) return null;
  return safeEqual(signature, sign(id)) ? id : null;
}

export async function createSession(db: DbOrTx, userId: string, now = new Date()): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({ userId, expiresAt: new Date(now.getTime() + SESSION_MS) })
    .returning({ id: sessions.id });
  return row.id;
}

export async function setSessionCookie(sessionId: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, `${sessionId}.${sign(sessionId)}`, {
    ...cookieOptions,
    maxAge: COOKIE_SECONDS,
  });
}

/** Ends the session on the server as well, so a copied cookie stops working too. */
export async function endSession(now = new Date()): Promise<void> {
  const jar = await cookies();
  const id = readSessionId(jar.get(SESSION_COOKIE)?.value);
  jar.set(SESSION_COOKIE, "", { ...cookieOptions, maxAge: 0 });
  if (id) await getDb().update(sessions).set({ revokedAt: now }).where(eq(sessions.id, id));
}

/** For member removal and account deletion: signs the person out everywhere. */
export async function revokeUserSessions(
  db: DbOrTx,
  userId: string,
  now = new Date(),
): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

export async function getCurrentUser(now = new Date()): Promise<CurrentUser | null> {
  const id = readSessionId((await cookies()).get(SESSION_COOKIE)?.value);
  if (!id) return null;
  const db = getDb();
  const live = and(eq(sessions.id, id), isNull(sessions.revokedAt), gt(sessions.expiresAt, now));
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(live);
  if (!row) return null;

  const { expiresAt, ...user } = row;
  // Slide at most once a day. `live` is repeated so a session revoked meanwhile stays revoked.
  if (expiresAt.getTime() - now.getTime() < SESSION_MS - DAY) {
    await db
      .update(sessions)
      .set({ expiresAt: new Date(now.getTime() + SESSION_MS) })
      .where(live);
  }
  return user;
}

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new HttpError(401);
  return user;
}

/**
 * Every /parents/:id handler calls this. Not signed in = 401. Anything else that is wrong is the
 * same 403 (other circle, not an active member, deleted parent, no such parent), so ids cannot be probed. It reads the
 * membership every time, so removing someone takes effect on their very next request.
 */
export async function requireMembership(
  parentId: string,
  minRole: Exclude<Role, "senior">,
): Promise<{ user: CurrentUser; membership: { id: string; circleId: string; role: Role } }> {
  const user = await requireUser();
  if (!UUID.test(parentId)) throw new HttpError(403);
  const [membership] = await getDb()
    .select({ id: memberships.id, circleId: memberships.circleId, role: memberships.role })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(
      and(
        eq(circles.parentId, parentId),
        eq(memberships.userId, user.id),
        eq(memberships.status, "active"),
        isNull(parents.deletedAt),
      ),
    );
  if (!membership || rank[membership.role] < rank[minRole]) throw new HttpError(403);
  return { user, membership };
}

/** For pages: 401 goes to sign-in and comes back afterwards, 403 looks like a page that is not there. */
export async function pageGuard<T>(returnTo: string, guard: () => Promise<T>): Promise<T> {
  try {
    return await guard();
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    if (error.status === 403) notFound();
    redirect(`/login?next=${encodeURIComponent(safeNextPath(returnTo))}`);
  }
}
