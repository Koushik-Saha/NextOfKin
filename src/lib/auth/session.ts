import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import {
  checkins,
  circles,
  memberRole,
  memberships,
  parents,
  seniorDoor,
  sessions,
  users,
} from "@/db/schema";
import { getDb, type DbOrTx } from "@/lib/db";
import { setErrorUser } from "@/lib/observability";
import { keyedHash, safeEqual } from "./crypto";
import { HttpError } from "./http";
import { safeNextPath } from "./next-path";
import { hashPhone } from "./senior-keys";

export const SESSION_COOKIE = "nextofkin_session";
export const SENIOR_COOKIE = "nextofkin_senior";
const DAY = 24 * 3_600_000;
const SESSION_MS = 30 * DAY;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// The sessions row decides when a session ends: 30 days after it was last used. The cookie only has
// to outlive that. Pages cannot set cookies while rendering, so a 30-day cookie could not slide.
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;
const COOKIE_SECONDS = (400 * DAY) / 1000;

export type CurrentUser = { id: string; email: string; displayName: string | null };
export type Role = (typeof memberRole.enumValues)[number];
export type SeniorDoor = (typeof seniorDoor.enumValues)[number];

/**
 * The two kinds share no fields but `kind`, so code written for one cannot compile against the
 * other. This type and the two guards below are the only way to a session: no page decides for itself.
 */
export type UserSession = { kind: "user"; user: CurrentUser };
export type SeniorSession = {
  kind: "senior";
  membershipId: string;
  parentId: string;
  door: SeniorDoor;
};
export type Session = UserSession | SeniorSession;

// The senior comes in through their own link and never through an account, so they rank below all.
const rank: Record<Role, number> = { senior: 0, viewer: 1, admin: 2 };

const sign = (sessionId: string) => keyedHash("SESSION_SECRET", "session", sessionId);
const expiry = (now: Date) => new Date(now.getTime() + SESSION_MS);

/** The session id inside a cookie value, or null if the signature does not match. */
function readSessionId(value: string | undefined): string | null {
  const [id = "", signature = "", extra] = value?.split(".") ?? [];
  if (extra !== undefined || !UUID.test(id)) return null;
  return safeEqual(signature, sign(id)) ? id : null;
}

export async function createSession(db: DbOrTx, userId: string, now = new Date()): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({ kind: "user", userId, expiresAt: expiry(now) })
    .returning({ id: sessions.id });
  return row.id;
}

/** `doorHash` ties the session to the exact link or phone number it came through. */
export async function createSeniorSession(
  db: DbOrTx,
  from: { membershipId: string; door: SeniorDoor; doorHash: string },
  now = new Date(),
): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({ kind: "senior", ...from, expiresAt: expiry(now) })
    .returning({ id: sessions.id });
  return row.id;
}

async function setCookie(name: string, sessionId: string): Promise<void> {
  (await cookies()).set(name, `${sessionId}.${sign(sessionId)}`, {
    ...cookieOptions,
    maxAge: COOKIE_SECONDS,
  });
}
export const setSessionCookie = (sessionId: string) => setCookie(SESSION_COOKIE, sessionId);
export const setSeniorCookie = (sessionId: string) => setCookie(SENIOR_COOKIE, sessionId);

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

/** What the session row itself says it is. Which cookie it arrived in never decides its kind. */
async function loadSession(id: string, now: Date): Promise<Session | null> {
  const db = getDb();
  const live = and(eq(sessions.id, id), isNull(sessions.revokedAt), gt(sessions.expiresAt, now));
  const [row] = await db
    .select({
      expiresAt: sessions.expiresAt,
      kind: sessions.kind,
      door: sessions.door,
      doorHash: sessions.doorHash,
      user: { id: users.id, email: users.email, displayName: users.displayName },
      member: {
        id: memberships.id,
        role: memberships.role,
        status: memberships.status,
        linkTokenHash: memberships.linkTokenHash,
      },
      // Door "day": the morning text's link, alive only while that day's link is.
      dayLink: checkins.promptTokenHash,
      parent: { id: parents.id, phone: parents.phone, deletedAt: parents.deletedAt },
    })
    .from(sessions)
    .leftJoin(users, eq(users.id, sessions.userId))
    .leftJoin(memberships, eq(memberships.id, sessions.membershipId))
    .leftJoin(circles, eq(circles.id, memberships.circleId))
    .leftJoin(parents, eq(parents.id, circles.parentId))
    .leftJoin(
      checkins,
      and(
        eq(sessions.door, "day"),
        eq(checkins.parentId, parents.id),
        eq(checkins.promptTokenHash, sessions.doorHash),
        gt(checkins.promptLinkExpiresAt, now),
      ),
    )
    .where(live);
  if (!row) return null;

  let session: Session;
  if (row.kind === "user") {
    if (!row.user) return null;
    session = { kind: "user", user: row.user };
    // Step 20: an error report says which account, by internal id only.
    setErrorUser(row.user.id);
  } else {
    const { member, parent, door, doorHash } = row;
    if (!member || !parent || !door || !doorHash) return null;
    if (member.role !== "senior" || member.status !== "active" || parent.deletedAt) return null;
    // Replacing or clearing the link, or changing the phone, ends every session that came through it.
    const current =
      door === "link"
        ? member.linkTokenHash
        : door === "day"
          ? row.dayLink
          : parent.phone && hashPhone(parent.phone);
    if (!current || !safeEqual(current, doorHash)) return null;
    session = { kind: "senior", membershipId: member.id, parentId: parent.id, door };
  }

  // Slide at most once a day. `live` is repeated so a session revoked meanwhile stays revoked.
  if (row.expiresAt.getTime() - now.getTime() < SESSION_MS - DAY) {
    await db
      .update(sessions)
      .set({ expiresAt: expiry(now) })
      .where(live);
  }
  return session;
}

async function readCookie(name: string, now: Date): Promise<Session | null> {
  const id = readSessionId((await cookies()).get(name)?.value);
  return id ? loadSession(id, now) : null;
}

export async function getCurrentUser(now = new Date()): Promise<CurrentUser | null> {
  const session = await readCookie(SESSION_COOKIE, now);
  return session?.kind === "user" ? session.user : null;
}

export async function getSeniorSession(now = new Date()): Promise<SeniorSession | null> {
  const session = await readCookie(SENIOR_COOKIE, now);
  return session?.kind === "senior" ? session : null;
}

/**
 * The hard rule for every child surface: only a `user` session passes. A senior is told 403, not
 * 401, because signing in is not something they should ever be asked to do.
 */
export async function requireUser(now = new Date()): Promise<CurrentUser> {
  const session = (await readCookie(SESSION_COOKIE, now)) ?? (await readCookie(SENIOR_COOKIE, now));
  if (!session) throw new HttpError(401);
  if (session.kind !== "user") throw new HttpError(403);
  return session.user;
}

/** The mirror image, for senior surfaces. Pass door: "link" where a text code is not enough (D9). */
export async function requireSenior(
  { door }: { door?: SeniorDoor | readonly SeniorDoor[] } = {},
  now = new Date(),
): Promise<SeniorSession> {
  const session = (await readCookie(SENIOR_COOKIE, now)) ?? (await readCookie(SESSION_COOKIE, now));
  if (!session) throw new HttpError(401);
  const doors = door === undefined ? null : typeof door === "string" ? [door] : door;
  if (session.kind !== "senior" || (doors && !doors.includes(session.door)))
    throw new HttpError(403);
  return session;
}

/**
 * Every /parents/:id handler calls this. Not signed in = 401. Anything else that is wrong is the
 * same 403 (other circle, not an active member, deleted parent, no such parent), so ids cannot be
 * probed. It reads the membership every time, so removing someone takes effect on their very next
 * request.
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

/** A link (door a, or that morning's text) leads to check-in; a text code leads to who-can-see (D9). */
export const seniorHome = (door: SeniorDoor) =>
  door === "otp" ? "/senior/who-can-see" : "/senior/checkin";

/**
 * For child pages. 401 goes to sign-in and comes back afterwards. A senior goes back to their own
 * page rather than seeing an error. Any other 403 looks like a page that is not there.
 */
export async function pageGuard<T>(returnTo: string, guard: () => Promise<T>): Promise<T> {
  try {
    return await guard();
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    if (error.status === 403) {
      const senior = (await getCurrentUser()) ? null : await getSeniorSession();
      if (senior) redirect(seniorHome(senior.door));
      notFound();
    }
    redirect(`/login?next=${encodeURIComponent(safeNextPath(returnTo))}`);
  }
}

/** For senior pages. Never an error and never a sign-in form: just the next calm place to be. */
export async function seniorPageGuard(
  options: { door?: SeniorDoor | readonly SeniorDoor[] } = {},
  otherwise: "/senior/start" | "/senior/code" = "/senior/start",
): Promise<SeniorSession> {
  try {
    return await requireSenior(options);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    const senior = await getSeniorSession();
    redirect(senior ? seniorHome(senior.door) : otherwise);
  }
}
