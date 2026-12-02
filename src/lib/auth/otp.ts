import { randomInt } from "node:crypto";
import { eq, lt, sql } from "drizzle-orm";
import { phoneOtps } from "@/db/schema";
import type { Db, DbOrTx } from "@/lib/db";
import { safeEqual } from "./crypto";
import { hashCode, hashPhone } from "./senior-keys";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const OTP_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LOCK_MINUTES = 10;

type Row = typeof phoneOtps.$inferSelect;

/** The row for this phone, locked so that simultaneous guesses are counted one after another. */
async function lockRow(tx: DbOrTx, phone: string, now: Date): Promise<Row> {
  const phoneHash = hashPhone(phone);
  await tx.insert(phoneOtps).values({ phoneHash, updatedAt: now }).onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(phoneOtps)
    .where(eq(phoneOtps.phoneHash, phoneHash))
    .for("update");
  return row;
}

const isLocked = (row: Row, now: Date) => row.lockedUntil !== null && row.lockedUntil > now;

/**
 * Makes a code for this phone. Null while the phone is locked. For a phone that matches nobody it
 * does the same work but stores no code, so nothing can ever be guessed. A new code does not forget
 * earlier wrong guesses, or asking again would be a way around the limit.
 */
export async function createOtp(
  db: Db,
  phone: string,
  matched: boolean,
  now = new Date(),
): Promise<string | null> {
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  return db.transaction(async (tx) => {
    const row = await lockRow(tx, phone, now);
    if (isLocked(row, now)) return null;
    await tx
      .update(phoneOtps)
      .set({
        codeHash: matched ? hashCode(phone, code) : null,
        expiresAt: new Date(now.getTime() + OTP_MINUTES * MIN),
        updatedAt: now,
      })
      .where(eq(phoneOtps.id, row.id));
    await tx.execute(
      sql`delete from ${phoneOtps} where ${lt(phoneOtps.updatedAt, new Date(now.getTime() - DAY))}
        and ${phoneOtps.id} <> ${row.id}`,
    );
    return code;
  });
}

/** What to do once the code is right: finish, ask who is there, or refuse after all. */
export type OnCorrect<T, P> = { done: T } | { choose: P } | null;

export type OtpResult<T, P> =
  | { status: "ok"; value: T }
  | { status: "choose"; people: P }
  | { status: "wrong" }
  | { status: "locked" };

/**
 * Checks a code, counting wrong ones. `onCorrect` runs in the same transaction. Asking who is there
 * neither uses the code up nor counts as a try. Refusing counts as wrong. Wrong, expired and
 * never-requested all look the same.
 */
export async function checkOtp<T, P>(
  db: Db,
  phone: string,
  code: string,
  onCorrect: (tx: DbOrTx) => Promise<OnCorrect<T, P>>,
  now = new Date(),
): Promise<OtpResult<T, P>> {
  return db.transaction(async (tx) => {
    const row = await lockRow(tx, phone, now);
    if (isLocked(row, now)) return { status: "locked" };

    const matches = row.codeHash !== null && safeEqual(row.codeHash, hashCode(phone, code));
    if (matches && row.expiresAt && row.expiresAt > now) {
      const next = await onCorrect(tx);
      if (next && "choose" in next) return { status: "choose", people: next.choose };
      if (next) {
        await tx
          .update(phoneOtps)
          .set({
            codeHash: null,
            attempts: 0,
            lastAttemptAt: null,
            lockedUntil: null,
            updatedAt: now,
          })
          .where(eq(phoneOtps.id, row.id));
        return { status: "ok", value: next.done };
      }
    }
    const windowStart = new Date(now.getTime() - OTP_LOCK_MINUTES * MIN);
    const fresh =
      row.lockedUntil !== null || !row.lastAttemptAt || row.lastAttemptAt <= windowStart;
    const attempts = (fresh ? 0 : row.attempts) + 1;
    const locked = attempts >= OTP_MAX_ATTEMPTS;
    await tx
      .update(phoneOtps)
      .set({
        attempts,
        lastAttemptAt: now,
        lockedUntil: locked ? new Date(now.getTime() + OTP_LOCK_MINUTES * MIN) : null,
        ...(locked ? { codeHash: null } : {}),
        updatedAt: now,
      })
      .where(eq(phoneOtps.id, row.id));
    return { status: locked ? "locked" : "wrong" };
  });
}
