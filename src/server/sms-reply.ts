import { and, eq, isNull } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import { circles, memberships, parents } from "@/db/schema";
import { getDb } from "@/lib/db";
import { phoneSchema } from "@/lib/validation/phone";
import { respondToCheckin } from "./checkin-respond";

// Step 12: a text back to the check-in number. "OK" (or "okay", any case, first word) checks in
// the senior whose phone sent it. Anything else changes nothing and gets one gentle line back.

export const REPLIES = {
  thanks: "Thank you — your family can see you’re okay.",
  howTo: "Reply OK to check in, or tap your check-in link.",
  notSetUp: "Thank you. Your family hasn’t chosen a time for your daily check-in yet.",
  shared: "More than one person uses this phone. Please tap your own check-in link.",
  unknown: "This number isn’t set up for daily check-ins.",
} as const;

/** "OK", "ok!", "Okay thanks" → yes; "not ok", "k", "" → no. */
export function isOk(body: string): boolean {
  const first = /^[a-z]+/.exec(body.trim().toLowerCase())?.[0];
  return first === "ok" || first === "okay";
}

export type SmsOutcome = keyof typeof REPLIES;

/**
 * Returns the line to text back, and for the log what happened and to whose circle (ids only;
 * never the text that came in).
 */
export async function handleSmsReply(
  from: string,
  body: string,
  now = new Date(),
): Promise<{ reply: string; outcome: SmsOutcome; parentId: string | null }> {
  const db = getDb();
  const phone = phoneSchema.safeParse(from);
  const seniors = phone.success
    ? await db
        .select({ parentId: parents.id })
        .from(memberships)
        .innerJoin(circles, eq(circles.id, memberships.circleId))
        .innerJoin(parents, eq(parents.id, circles.parentId))
        .where(
          and(
            eq(parents.phone, phone.data),
            eq(memberships.role, "senior"),
            eq(memberships.status, "active"),
            isNull(parents.deletedAt),
          ),
        )
    : [];
  const answer = (outcome: SmsOutcome, parentId: string | null = null) => ({
    reply: REPLIES[outcome],
    outcome,
    parentId,
  });

  if (seniors.length === 0) {
    // Recorded without the number: the log says it happened, not who tried.
    await writeAudit(db, { parentId: null, action: "sms.unknown_sender" });
    return answer("unknown");
  }
  // A couple sharing one phone: neither parent id is logged, as the text could be either's.
  if (!isOk(body)) return answer("howTo", seniors.length === 1 ? seniors[0].parentId : null);
  // A couple sharing one phone: an OK can't say which of them it is, so neither is checked in.
  if (seniors.length > 1) return answer("shared");

  const { parentId } = seniors[0];
  const checked = await respondToCheckin(parentId, "sms", now);
  return answer(checked.ok ? "thanks" : "notSetUp", parentId);
}
