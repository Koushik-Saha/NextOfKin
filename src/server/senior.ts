import { and, asc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import {
  checkins,
  circles,
  memberships,
  parents,
  retiredSeniorLinks,
  sessions,
  users,
} from "@/db/schema";
import { requireSecret } from "@/lib/auth/crypto";
import { checkOtp, createOtp, OTP_MINUTES } from "@/lib/auth/otp";
import { takeRateLimit } from "@/lib/auth/rate-limit";
import { hashDayLink, hashPhone, hashSeniorLink, newSeniorLink } from "@/lib/auth/senior-keys";
import {
  createSeniorSession,
  getCurrentUser,
  setSeniorCookie,
  type SeniorSession,
} from "@/lib/auth/session";
import { getDb, type DbOrTx } from "@/lib/db";
import { sendSms } from "@/lib/twilio";

const HOUR = 3_600_000;

/** An active senior of a parent that has not been deleted. Both doors go through this. */
const activeSenior = and(
  eq(memberships.role, "senior"),
  eq(memberships.status, "active"),
  isNull(parents.deletedAt),
);

// ---- Door a: the personal link ----

async function findSeniorByLink(db: DbOrTx, tokenHash: string) {
  const [senior] = await db
    .select({ membershipId: memberships.id })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(and(eq(memberships.linkTokenHash, tokenHash), activeSenior));
  return senior ?? null;
}

export type SeniorLinkState =
  | { alive: true }
  /** `call` is set only for a link that was once real, so guessing never reveals a phone number. */
  | { alive: false; call: { name: string | null; phone: string } | null };

export async function readSeniorLink(token: string): Promise<SeniorLinkState> {
  const db = getDb();
  const tokenHash = hashSeniorLink(token);
  if (await findSeniorByLink(db, tokenHash)) return { alive: true };
  const [retired] = await db
    .select({ circleId: memberships.circleId })
    .from(retiredSeniorLinks)
    .innerJoin(memberships, eq(memberships.id, retiredSeniorLinks.membershipId))
    .where(eq(retiredSeniorLinks.tokenHash, tokenHash));
  return { alive: false, call: retired ? await firstAdminToCall(db, retired.circleId) : null };
}

async function firstAdminToCall(db: DbOrTx, circleId: string) {
  const [admin] = await db
    .select({ name: users.displayName, phone: users.phone })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(
      and(
        eq(memberships.circleId, circleId),
        eq(memberships.role, "admin"),
        eq(memberships.status, "active"),
        isNotNull(users.phone),
        isNull(parents.deletedAt),
      ),
    )
    .orderBy(asc(memberships.createdAt), asc(memberships.id))
    .limit(1);
  return admin?.phone ? { name: admin.name, phone: admin.phone } : null;
}

/** Swaps a live link for a senior session. False if the link is dead. */
export async function openSeniorLink(token: string): Promise<boolean> {
  const db = getDb();
  const doorHash = hashSeniorLink(token);
  const senior = await findSeniorByLink(db, doorHash);
  if (!senior) return false;
  await setSeniorCookie(
    await createSeniorSession(db, { membershipId: senior.membershipId, door: "link", doorHash }),
  );
  return true;
}

// ---- Door "day": the link in that morning's check-in text (Step 11) ----

/** The active senior whose check-in text carried this one-day link, while it still works. */
async function findSeniorByDayLink(db: DbOrTx, tokenHash: string, now: Date) {
  const [senior] = await db
    .select({ membershipId: memberships.id })
    .from(checkins)
    .innerJoin(circles, eq(circles.parentId, checkins.parentId))
    .innerJoin(memberships, eq(memberships.circleId, circles.id))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(
      and(
        eq(checkins.promptTokenHash, tokenHash),
        gt(checkins.promptLinkExpiresAt, now),
        activeSenior,
      ),
    );
  return senior ?? null;
}

export async function dayLinkAlive(token: string, now = new Date()): Promise<boolean> {
  return (await findSeniorByDayLink(getDb(), hashDayLink(token), now)) !== null;
}

/** Swaps a live one-day link for a senior session that reaches check-in only. */
export async function openDayLink(token: string, now = new Date()): Promise<boolean> {
  const db = getDb();
  const doorHash = hashDayLink(token);
  const senior = await findSeniorByDayLink(db, doorHash, now);
  if (!senior) return false;
  await setSeniorCookie(
    await createSeniorSession(
      db,
      { membershipId: senior.membershipId, door: "day", doorHash },
      now,
    ),
  );
  return true;
}

/**
 * Replaces the senior's link, or only turns it off. The old link, and every session opened with it,
 * stops working at once. The caller must have passed requireMembership(parentId, "admin"). Returns
 * the new link, which exists nowhere else: only its hash is stored. Null if there is no senior.
 */
export async function replaceSeniorLink(
  {
    parentId,
    actorUserId,
    turnOff = false,
  }: { parentId: string; actorUserId: string; turnOff?: boolean },
  now = new Date(),
): Promise<{ url: string | null } | null> {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("APP_URL is not set");
  const next = turnOff ? null : newSeniorLink();
  return getDb().transaction(async (tx) => {
    const [senior] = await tx
      .select({ id: memberships.id, oldHash: memberships.linkTokenHash })
      .from(memberships)
      .innerJoin(circles, eq(circles.id, memberships.circleId))
      .innerJoin(parents, eq(parents.id, circles.parentId))
      .where(and(eq(circles.parentId, parentId), activeSenior))
      .for("update", { of: memberships });
    if (!senior) return null;
    if (senior.oldHash) {
      await tx
        .insert(retiredSeniorLinks)
        .values({ membershipId: senior.id, tokenHash: senior.oldHash });
    }
    await tx
      .update(memberships)
      .set({ linkTokenHash: next?.tokenHash ?? null })
      .where(eq(memberships.id, senior.id));
    // Sessions are already dead, because their door hash no longer matches. This also records when.
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(sessions.membershipId, senior.id),
          eq(sessions.door, "link"),
          isNull(sessions.revokedAt),
        ),
      );
    await writeAudit(tx, {
      parentId,
      actorUserId,
      action: next ? "senior_link.replaced" : "senior_link.turned_off",
    });
    return { url: next ? new URL(`/senior/t/${next.token}`, appUrl).toString() : null };
  });
}

// ---- Door b: a code by text message ----

export type Person = { id: string; name: string };

/** Every active senior with this phone. A couple sharing one phone is two people. */
async function findSeniorsByPhone(db: DbOrTx, phone: string): Promise<Person[]> {
  return db
    .select({ id: memberships.id, name: parents.fullName })
    .from(memberships)
    .innerJoin(circles, eq(circles.id, memberships.circleId))
    .innerJoin(parents, eq(parents.id, circles.parentId))
    .where(and(eq(parents.phone, phone), activeSenior))
    .orderBy(asc(parents.fullName), asc(memberships.id));
}

/**
 * Prepares a code and returns the job that texts it, or null when nothing is to be sent. The route
 * runs the job after it has answered, so a real number does not take longer to answer than a made-up one.
 */
export async function requestSeniorCode(
  phone: string,
  ip: string | null,
  now = new Date(),
): Promise<(() => Promise<void>) | null> {
  // Setup mistakes fail loudly for everyone, instead of claiming a code was sent.
  requireSecret("SESSION_SECRET");
  requireSecret("MAGIC_LINK_SECRET");
  try {
    const db = getDb();
    const limits = [
      { key: `otp:${phone}`, max: 5, windowMs: HOUR, cooldownMs: 60_000 },
      ...(ip ? [{ key: `otp-ip:${ip}`, max: 20, windowMs: HOUR }] : []),
    ];
    if (!(await takeRateLimit(db, limits, now))) return null;
    const matched = (await findSeniorsByPhone(db, phone)).length > 0;
    const code = await createOtp(db, phone, matched, now);
    if (!code || !matched) return null;
    return async () => {
      try {
        await sendSms({
          to: phone,
          body: `Your NextOfKin code is ${code}. It works for ${OTP_MINUTES} minutes.`,
        });
      } catch (error) {
        logFailure("Text message", error);
      }
    };
  } catch (error) {
    logFailure("Code request", error);
    return null;
  }
}

/** Name only: database and Twilio errors can contain the phone number or the code. */
function logFailure(what: string, error: unknown) {
  console.error(`${what} failed:`, error instanceof Error ? error.name : "unknown");
}

/**
 * Checks a text code. When several people share the phone, the right code first returns their
 * names, and is entered again together with the chosen person. Names are never shown before the
 * code is right.
 */
export async function enterSeniorCode(
  phone: string,
  code: string,
  ip: string | null,
  now = new Date(),
  person?: string,
): Promise<{ status: "ok" | "wrong" | "locked" } | { status: "choose"; people: Person[] }> {
  const db = getDb();
  if (
    ip &&
    !(await takeRateLimit(db, [{ key: `otp-try-ip:${ip}`, max: 60, windowMs: HOUR }], now))
  ) {
    return { status: "locked" };
  }
  const result = await checkOtp<string, Person[]>(
    db,
    phone,
    code,
    async (tx) => {
      // Looked up now, not when the code was sent: the phone may have been changed since.
      const people = await findSeniorsByPhone(tx, phone);
      const chosen =
        people.length === 1 && !person ? people[0] : people.find((p) => p.id === person);
      if (chosen) {
        const doorHash = hashPhone(phone);
        return {
          done: await createSeniorSession(
            tx,
            { membershipId: chosen.id, door: "otp", doorHash },
            now,
          ),
        };
      }
      return people.length > 0 ? { choose: people } : null;
    },
    now,
  );
  if (result.status === "ok") await setSeniorCookie(result.value);
  return result.status === "choose" ? result : { status: result.status };
}

// ---- On the senior's pages ----

/**
 * Saves the time zone the senior's device is in (Q7). Skipped when someone is also signed in with an
 * account: then this is most likely a child trying the link on their own phone, in their own time zone.
 */
export async function saveSeniorTimezone(session: SeniorSession, timezone: string): Promise<void> {
  if (await getCurrentUser()) return;
  await getDb()
    .update(parents)
    .set({ seniorTimezone: timezone })
    .where(and(eq(parents.id, session.parentId), isNull(parents.deletedAt)));
}

/** What the senior is called on their own pages: their first name. */
export async function getSeniorFirstName(session: SeniorSession): Promise<string> {
  const [parent] = await getDb()
    .select({ fullName: parents.fullName })
    .from(parents)
    .where(eq(parents.id, session.parentId));
  return parent?.fullName.trim().split(/\s+/)[0] ?? "";
}
