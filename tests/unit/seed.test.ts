import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DEMO, runSeed, seedDemo } from "@/db/demo-seed";
import * as s from "@/db/schema";
import { getDb } from "@/lib/db";
import { getEmergencyCard } from "@/server/emergency-card";
import { listParents } from "@/server/parents";
import { openShareLink, shareLinkAlive } from "@/server/share-links";
import { readSeniorLink } from "@/server/senior";

// Step 22: the demo seed. Deterministic, the demo family only, and never without SEED_DEMO=true.

const db = getDb();
const APP = "http://localhost:3000";

/** Rows in every table of the schema, by table name. */
async function rowCounts() {
  const result = await db.execute<{ table_name: string; n: string }>(sql`
    select table_name, (xpath('/row/n/text()',
      query_to_xml(format('select count(*) as n from %I', table_name), false, true, '')))[1]::text as n
    from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE' and table_name not like '%drizzle%'
    order by table_name`);
  return Object.fromEntries(result.rows.map((row) => [row.table_name, Number(row.n)]));
}

describe("the demo seed", () => {
  it("refuses without SEED_DEMO=true, before touching any database", async () => {
    const before = await rowCounts();
    for (const flag of [undefined, "", "1", "yes", "TRUE"]) {
      await expect(
        runSeed({ SEED_DEMO: flag, DATABASE_URL: process.env.DATABASE_URL }, () => {}),
      ).rejects.toThrow("Refusing to seed");
    }
    expect(await rowCounts()).toEqual(before);
  });

  it("still refuses a database on another computer unless that is asked for too", async () => {
    await expect(
      runSeed({ SEED_DEMO: "true", DATABASE_URL: "postgres://u:p@db.example.com/nok" }, () => {}),
    ).rejects.toThrow("Refusing to run");
  });

  it("run twice gives the same rows, and leaves every other family alone", async () => {
    // Someone else's family, which a reseed must never touch.
    const [other] = await db
      .insert(s.parents)
      .values({ fullName: "Other Parent", dateOfBirth: "1950-01-01", primaryLanguage: "English" })
      .returning();
    await db.insert(s.allergies).values({ parentId: other.id, allergen: "Latex" });

    const lines: string[] = [];
    const first = await runSeed(
      { SEED_DEMO: "true", DATABASE_URL: process.env.DATABASE_URL, APP_URL: APP },
      (text) => lines.push(text),
    );
    const once = await rowCounts();
    const second = await runSeed(
      { SEED_DEMO: "true", DATABASE_URL: process.env.DATABASE_URL, APP_URL: APP },
      () => {},
    );
    expect(await rowCounts()).toEqual(once);
    expect(second.parentId).toBe(first.parentId);
    // A reseed makes new links; the old ones are gone with the old data.
    expect(second.seniorUrl).not.toBe(first.seniorUrl);
    expect((await readSeniorLink(first.seniorUrl.split("/").at(-1)!)).alive).toBe(false);

    const [still] = await db.select().from(s.allergies).where(eq(s.allergies.parentId, other.id));
    expect(still.allergen).toBe("Latex");

    // The output names both accounts and each link, once.
    const printed = lines.join("\n");
    expect(printed).toContain(DEMO.sarahEmail);
    expect(printed).toContain(DEMO.davidEmail);
    expect(printed.split(first.seniorUrl)).toHaveLength(2);
    expect(printed.split(first.shareUrl)).toHaveLength(2);
  });

  it("the printed links work, and every screen has realistic data", async () => {
    const now = new Date("2026-12-06T20:00:00Z"); // noon in Los Angeles
    const seeded = await seedDemo(db, { now, appUrl: APP });
    expect(seeded.seniorUrl).toMatch(/^http:\/\/localhost:3000\/senior\/t\/[\w-]{43}$/);
    expect(seeded.shareUrl).toMatch(/^http:\/\/localhost:3000\/share\/[\w-]{43}$/);

    // Margaret's link opens her page; the share link opens the card (and is logged).
    const senior = await readSeniorLink(seeded.seniorUrl.split("/").at(-1)!);
    expect(senior.alive).toBe(true);
    const share = seeded.shareUrl.split("/").at(-1)!;
    expect(await shareLinkAlive(share, now)).toBe(true);
    expect(await openShareLink(share, now)).toBeTruthy();

    // Sarah is an Admin and David a Viewer of Margaret.
    const [sarah] = await db.select().from(s.users).where(eq(s.users.email, DEMO.sarahEmail));
    const [david] = await db.select().from(s.users).where(eq(s.users.email, DEMO.davidEmail));
    expect((await listParents(sarah.id)).map((p) => [p.fullName, p.role])).toEqual([
      ["Margaret Ellis", "admin"],
    ]);
    expect((await listParents(david.id)).map((p) => p.role)).toEqual(["viewer"]);

    // The card, as the Spec's sample.
    const card = (await getEmergencyCard(seeded.parentId, now))!;
    expect(card).toBeTruthy();
    const text = JSON.stringify(card);
    for (const fact of [
      "Margaret Ellis",
      "O+",
      "Penicillin",
      "Hypertension",
      "Type 2 diabetes",
      "Lisinopril",
      "Warfarin",
      "Metformin",
      "Dr. Anita Patel",
      "Medicare",
      "CVS Pharmacy",
      "Good Samaritan Hospital",
      "Ana Torres",
    ]) {
      expect(text, fact).toContain(fact);
    }
    // Ibuprofen is history, not on the card.
    expect(text).not.toContain("Ibuprofen");

    // Three days of check-ins: missed + resolved, OK by text, waiting today.
    const days = await db
      .select()
      .from(s.checkins)
      .where(eq(s.checkins.parentId, seeded.parentId))
      .orderBy(s.checkins.localDate);
    expect(days.map((d) => [d.localDate, d.status, d.method, d.resolutionNote])).toEqual([
      ["2026-12-04", "missed", null, "Reached her by phone"],
      ["2026-12-05", "ok", "sms", null],
      ["2026-12-06", "pending", null, null],
    ]);
    expect(days[2].dueAt).toEqual(new Date("2026-12-06T17:00:00Z")); // 9:00 AM in Los Angeles

    // Share links: one live for 30 days, one revoked; audit rows include a view and a settings change.
    const links = await db
      .select()
      .from(s.shareLinks)
      .where(eq(s.shareLinks.parentId, seeded.parentId));
    expect(links.map((l) => Boolean(l.revokedAt)).sort()).toEqual([false, true]);
    const live = links.find((l) => !l.revokedAt)!;
    expect(live.expiresAt).toEqual(new Date(now.getTime() + 30 * 86_400_000));
    const actions = (
      await db.select().from(s.auditLog).where(eq(s.auditLog.parentId, seeded.parentId))
    ).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["share_view", "checkin.settings_changed"]));
  });

  it("uses only fictional 555-01xx numbers and example.com addresses", async () => {
    await seedDemo(db, { appUrl: APP });
    const [parent] = await db.select().from(s.parents).where(eq(s.parents.id, DEMO.parentId));
    const phones = [
      parent.phone,
      parent.pharmacyPhone,
      parent.proxyPhone,
      ...(await db.select().from(s.users))
        .filter((u) => u.email.endsWith("ellis@example.com"))
        .map((u) => u.phone),
      ...(
        await db
          .select()
          .from(s.emergencyContacts)
          .where(eq(s.emergencyContacts.parentId, DEMO.parentId))
      ).map((c) => c.phone),
      ...(await db.select().from(s.doctors).where(eq(s.doctors.parentId, DEMO.parentId))).flatMap(
        (d) => [d.officePhone, d.afterHoursPhone],
      ),
    ];
    expect(phones.length).toBeGreaterThan(8);
    for (const phone of phones) expect(phone).toMatch(/^\+1\d{3}55501\d{2}$/);
    const emails = (
      await db
        .select()
        .from(s.emergencyContacts)
        .where(eq(s.emergencyContacts.parentId, DEMO.parentId))
    ).map((c) => c.email);
    for (const email of emails) expect(email).toMatch(/@example\.com$/);
  });
  it("on staging, takes real addresses for Sarah and David, and a reseed still replaces them", async () => {
    const env = {
      SEED_DEMO: "true",
      DATABASE_URL: process.env.DATABASE_URL,
      APP_URL: APP,
      SEED_SARAH_EMAIL: "owner+sarah@example.org",
      SEED_DAVID_EMAIL: "owner+david@example.org",
    };
    const lines: string[] = [];
    const seeded = await runSeed(env, (text) => lines.push(text));
    expect([seeded.sarahEmail, seeded.davidEmail]).toEqual([
      "owner+sarah@example.org",
      "owner+david@example.org",
    ]);
    expect(lines.join("\n")).toContain("owner+sarah@example.org");
    const [sarah] = await db.select().from(s.users).where(eq(s.users.id, DEMO.sarahId));
    expect(sarah.email).toBe("owner+sarah@example.org");

    // Back to the defaults: the same two accounts, by id, nothing left over.
    await runSeed({ ...env, SEED_SARAH_EMAIL: "", SEED_DAVID_EMAIL: "" }, () => {});
    const left = await db
      .select()
      .from(s.users)
      .where(eq(s.users.email, "owner+sarah@example.org"));
    expect(left).toEqual([]);
    const [back] = await db.select().from(s.users).where(eq(s.users.id, DEMO.sarahId));
    expect(back.email).toBe(DEMO.sarahEmail);
  });
});
