import { eq, inArray, or } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { newSeniorLink } from "../lib/auth/senior-keys";
import { hashShareToken } from "../lib/auth/share-keys";
import { zonedDate, zonedMoment } from "../server/zoned-time";
import * as schema from "./schema";
import { assertSafeTarget, resolveDatabaseUrl } from "./target";

// Step 22: the demo family (the Wires' own sample people), so the product can be shown and tried
// in five minutes. Re-running wipes the demo family only and puts it back the same way. Every
// phone number is in the fictional 555-01xx range and every address is @example.com: no real
// data, ever, in a seed.

type Db = NodePgDatabase<typeof schema>;
type Env = Record<string, string | undefined>;

/** Fixed ids, so the walkthrough's addresses stay the same after every reseed. */
export const DEMO = {
  parentId: "d3e0a000-0000-4000-8000-000000000001",
  circleId: "d3e0a000-0000-4000-8000-000000000002",
  sarahId: "d3e0a000-0000-4000-8000-000000000003",
  davidId: "d3e0a000-0000-4000-8000-000000000004",
  /** The day before yesterday: missed, then resolved (its S15 page is in the walkthrough). */
  missedCheckinId: "d3e0a000-0000-4000-8000-000000000005",
  sarahEmail: "sarah.ellis@example.com",
  davidEmail: "david.ellis@example.com",
  zone: "America/Los_Angeles",
} as const;

const PHONE = {
  margaret: "+12135550100",
  sarah: "+12135550101",
  david: "+12135550102",
  ana: "+12135550103",
  patelOffice: "+12135550104",
  patelAfterHours: "+12135550105",
  cvs: "+12135550106",
} as const;

const MINUTE = 60_000;
const DAY = 86_400_000;
const daysBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) - days * DAY).toISOString().slice(0, 10);

export type SeedResult = {
  parentId: string;
  sarahEmail: string;
  davidEmail: string;
  seniorUrl: string;
  shareUrl: string;
};

/** Refuses unless SEED_DEMO=true: the seed deletes and rewrites data, so it never runs by chance. */
export function assertSeedAllowed(env: Env = process.env) {
  if (env.SEED_DEMO !== "true") {
    throw new Error(
      "Refusing to seed: this replaces the demo family's data. Run it again with SEED_DEMO=true in front.",
    );
  }
}

/** Wipes the demo family (and nothing else) and seeds it again, as of `now`. */
export async function seedDemo(
  db: Db,
  {
    now = new Date(),
    appUrl,
    sarahEmail = DEMO.sarahEmail,
    davidEmail = DEMO.davidEmail,
  }: {
    now?: Date;
    appUrl: string;
    /** On staging, addresses that can really receive the sign-in emails (never saved in code). */
    sarahEmail?: string;
    davidEmail?: string;
  },
): Promise<SeedResult> {
  const emails = [...new Set([DEMO.sarahEmail, DEMO.davidEmail, sarahEmail, davidEmail])];
  const s = schema;
  const at = (ms: number) => new Date(now.getTime() + ms);
  const today = zonedDate(now, DEMO.zone);
  const yesterday = daysBefore(today, 1);
  const dayBefore = daysBefore(today, 2);
  const nineAm = (date: string) => zonedMoment(date, "09:00", DEMO.zone);
  const seniorLink = newSeniorLink();
  const shareToken = randomBytes(32).toString("base64url");

  await db.transaction(async (tx) => {
    // The demo family only: its parent (everything under it goes with it) and its two accounts.
    await tx.delete(s.parents).where(eq(s.parents.id, DEMO.parentId));
    // The demo accounts, by id and by any address they used (an account already using one of the
    // given addresses is replaced too: emails are unique).
    await tx
      .delete(s.users)
      .where(or(inArray(s.users.id, [DEMO.sarahId, DEMO.davidId]), inArray(s.users.email, emails)));
    await tx.delete(s.magicLinkTokens).where(inArray(s.magicLinkTokens.email, emails));

    await tx.insert(s.users).values([
      { id: DEMO.sarahId, email: sarahEmail, displayName: "Sarah", phone: PHONE.sarah },
      { id: DEMO.davidId, email: davidEmail, displayName: "David", phone: PHONE.david },
    ]);
    await tx.insert(s.parents).values({
      id: DEMO.parentId,
      fullName: "Margaret Ellis",
      dateOfBirth: "1948-03-04",
      primaryLanguage: "English",
      homeAddress: "412 Palm Terrace, Los Angeles, CA 90027",
      bloodType: "O+",
      phone: PHONE.margaret,
      pharmacyName: "CVS Pharmacy",
      pharmacyPhone: PHONE.cvs,
      preferredHospital: "Good Samaritan Hospital",
      dnrStatus: "yes",
      proxyName: "Sarah Ellis",
      proxyPhone: PHONE.sarah,
      checkinTime: "09:00",
      graceMinutes: 120,
      seniorTimezone: DEMO.zone,
      setupTimezone: DEMO.zone,
      cardUpdatedAt: at(-2 * DAY),
      cardUpdatedByUserId: DEMO.sarahId,
      medsUpdatedAt: at(-2 * DAY),
      createdAt: at(-14 * DAY),
    });
    await tx.insert(s.circles).values({ id: DEMO.circleId, parentId: DEMO.parentId });
    await tx.insert(s.memberships).values([
      {
        circleId: DEMO.circleId,
        userId: DEMO.sarahId,
        role: "admin",
        status: "active",
        relationship: "daughter",
      },
      {
        circleId: DEMO.circleId,
        userId: DEMO.davidId,
        role: "viewer",
        status: "active",
        relationship: "son",
        invitedName: "David",
        invitedByUserId: DEMO.sarahId,
        consentAt: at(-12 * DAY),
      },
      {
        circleId: DEMO.circleId,
        role: "senior",
        status: "active",
        linkTokenHash: seniorLink.tokenHash,
      },
    ]);

    // The emergency card.
    const parentId = DEMO.parentId;
    await tx
      .insert(s.allergies)
      .values({ parentId, allergen: "Penicillin", severity: "severe", reaction: "Anaphylaxis" });
    await tx.insert(s.conditions).values([
      { parentId, name: "Hypertension" },
      { parentId, name: "Type 2 diabetes" },
    ]);
    const [patel] = await tx
      .insert(s.doctors)
      .values({
        parentId,
        name: "Dr. Anita Patel",
        officePhone: PHONE.patelOffice,
        afterHoursPhone: PHONE.patelAfterHours,
        specialty: "Primary care",
      })
      .returning({ id: s.doctors.id });
    await tx.insert(s.medications).values([
      {
        parentId,
        name: "Lisinopril",
        dose: "10 mg",
        schedule: "Morning",
        times: ["08:00"],
        purpose: "Blood pressure",
        doctorId: patel.id,
      },
      {
        parentId,
        name: "Warfarin",
        dose: "5 mg",
        schedule: "Night",
        times: ["21:00"],
        purpose: "Blood thinner",
        doctorId: patel.id,
      },
      {
        parentId,
        name: "Metformin",
        dose: "500 mg",
        schedule: "Morning and night",
        times: ["08:00", "20:00"],
        purpose: "Diabetes",
        doctorId: patel.id,
      },
      {
        parentId,
        name: "Ibuprofen",
        dose: "200 mg",
        schedule: "As needed",
        purpose: "Joint pain",
        active: false,
        stoppedAt: at(-40 * DAY),
      },
    ]);
    await tx.insert(s.insurance).values({
      parentId,
      kind: "medicare",
      planName: "Medicare",
      memberId: "1EG4-TE5-MK73",
    });
    const [, , ana] = await tx
      .insert(s.emergencyContacts)
      .values([
        {
          parentId,
          name: "Sarah Ellis",
          relationship: "daughter",
          phone: PHONE.sarah,
          email: sarahEmail,
          callOrder: 1,
          notifyOnMiss: true,
        },
        {
          parentId,
          name: "David Ellis",
          relationship: "son",
          phone: PHONE.david,
          email: davidEmail,
          callOrder: 2,
        },
        {
          parentId,
          name: "Ana Torres",
          relationship: "neighbor",
          phone: PHONE.ana,
          email: "ana.torres@example.com",
          callOrder: 3,
          notifyOnMiss: true,
        },
      ])
      .returning({ id: s.emergencyContacts.id });
    const sarahMembership = (
      await tx
        .select({ id: s.memberships.id })
        .from(s.memberships)
        .where(eq(s.memberships.userId, DEMO.sarahId))
    )[0];

    // Check-ins: the day before yesterday missed and resolved, yesterday OK by text, today waiting.
    const missedDue = nineAm(dayBefore);
    const graceEnded = new Date(missedDue.getTime() + 120 * MINUTE);
    const [missed] = await tx
      .insert(s.checkins)
      .values({
        id: DEMO.missedCheckinId,
        parentId,
        localDate: dayBefore,
        status: "missed",
        dueAt: missedDue,
        graceEndsAt: graceEnded,
        timeZone: DEMO.zone,
        promptSentAt: missedDue,
        escalatedAt: graceEnded,
        acknowledgedAt: new Date(graceEnded.getTime() + 6 * MINUTE),
        acknowledgedByUserId: DEMO.sarahId,
        resolvedAt: new Date(graceEnded.getTime() + 14 * MINUTE),
        resolvedByUserId: DEMO.sarahId,
        resolution: "reached_by_phone",
        resolutionNote: "Reached her by phone",
      })
      .returning({ id: s.checkins.id });
    const yesterdayDue = nineAm(yesterday);
    await tx.insert(s.checkins).values([
      {
        parentId,
        localDate: yesterday,
        status: "ok",
        method: "sms",
        dueAt: yesterdayDue,
        graceEndsAt: new Date(yesterdayDue.getTime() + 120 * MINUTE),
        checkedInAt: new Date(yesterdayDue.getTime() + 12 * MINUTE),
        timeZone: DEMO.zone,
        promptSentAt: yesterdayDue,
      },
      {
        parentId,
        localDate: today,
        status: "pending",
        dueAt: nineAm(today),
        graceEndsAt: new Date(nineAm(today).getTime() + 120 * MINUTE),
        timeZone: DEMO.zone,
      },
    ]);
    // Who was told about the missed day, and who heard it was resolved.
    const sentAt = graceEnded;
    const resolvedSent = new Date(graceEnded.getTime() + 14 * MINUTE);
    await tx.insert(s.alerts).values([
      ...(["push", "sms", "email"] as const).map((channel) => ({
        checkinId: missed.id,
        membershipId: sarahMembership.id,
        recipientName: "Sarah",
        kind: "miss" as const,
        channel,
        status: "sent" as const,
        sentAt,
      })),
      ...(["sms", "email"] as const).flatMap((channel) => [
        {
          checkinId: missed.id,
          emergencyContactId: ana.id,
          recipientName: "Ana Torres",
          kind: "miss" as const,
          channel,
          status: "sent" as const,
          sentAt,
        },
        {
          checkinId: missed.id,
          emergencyContactId: ana.id,
          recipientName: "Ana Torres",
          kind: "resolution" as const,
          channel,
          status: "sent" as const,
          sentAt: resolvedSent,
        },
      ]),
    ]);

    // One live share link (30 days), one revoked; and a little history in the audit log.
    const [live] = await tx
      .insert(s.shareLinks)
      .values([
        {
          parentId,
          tokenHash: hashShareToken(shareToken),
          expiresAt: at(30 * DAY),
          createdByUserId: DEMO.sarahId,
        },
        {
          parentId,
          tokenHash: hashShareToken(randomBytes(32).toString("base64url")),
          expiresAt: at(20 * DAY),
          revokedAt: at(-3 * DAY),
          createdByUserId: DEMO.sarahId,
          createdAt: at(-10 * DAY),
        },
      ])
      .returning({ id: s.shareLinks.id });
    await tx.insert(s.auditLog).values([
      { parentId, action: "parent.created", actorUserId: DEMO.sarahId, createdAt: at(-14 * DAY) },
      { parentId, action: "invite.accepted", actorUserId: DEMO.davidId, createdAt: at(-12 * DAY) },
      {
        parentId,
        action: "checkin.settings_changed",
        actorUserId: DEMO.sarahId,
        createdAt: at(-5 * DAY),
      },
      { parentId, action: "share_view", shareLinkId: live.id, createdAt: at(-1 * DAY) },
    ]);
  });

  return {
    parentId: DEMO.parentId,
    sarahEmail,
    davidEmail,
    seniorUrl: new URL(`/senior/t/${seniorLink.token}`, appUrl).toString(),
    shareUrl: new URL(`/share/${shareToken}`, appUrl).toString(),
  };
}

/** `npm run db:seed`: the guards, the seed, and the links (each printed this once). */
export async function runSeed(env: Env = process.env, print = console.log) {
  assertSeedAllowed(env);
  const url = assertSafeTarget(resolveDatabaseUrl(env), env);
  const pool = new Pool({ connectionString: url });
  try {
    const seeded = await seedDemo(drizzle(pool, { schema }), {
      appUrl: env.APP_URL || "http://localhost:3000",
      sarahEmail: env.SEED_SARAH_EMAIL || undefined,
      davidEmail: env.SEED_DAVID_EMAIL || undefined,
    });
    print(
      [
        "Seeded the demo family (Margaret Ellis).",
        `  Sarah (Admin):  ${seeded.sarahEmail}  — sign in with the email link`,
        `  David (Viewer): ${seeded.davidEmail}  — sign in with the email link`,
        `  Margaret's check-in page (shown once): ${seeded.seniorUrl}`,
        `  Share link, 30 days (shown once):      ${seeded.shareUrl}`,
        `  Dashboard card: /dashboard/parents/${seeded.parentId}/card`,
      ].join("\n"),
    );
    return seeded;
  } finally {
    await pool.end();
  }
}
