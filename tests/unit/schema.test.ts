import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { describe, expect, inject, it } from "vitest";
import * as s from "@/db/schema";
import { getDb } from "@/lib/db";

const db = getDb();
const MIGRATIONS = "src/db/migrations";

const SPEC_TABLES = [
  "users",
  "parents",
  "circles",
  "memberships",
  "conditions",
  "allergies",
  "medications",
  "doctors",
  "insurance",
  "emergency_contacts",
  "documents",
  "checkins",
  "alerts",
  "share_links",
  "audit_log",
  "subscriptions",
  "removal_requests",
];
const EXTRA_TABLES = [
  "magic_link_tokens",
  "sessions",
  "rate_limit_events",
  "push_subscriptions",
  "retired_senior_links",
  "phone_otps",
  // Step 11: who is told about a missed check-in, on which channel (S13).
  "notification_preferences",
  // Step 24: each Twilio message id that acted, so a replayed OK does nothing.
  "sms_inbound",
];

type Rows = Record<string, string>[];
const query = async (text: string, on = db) => (await on.execute(sql.raw(text))).rows as Rows;
const tables = async (on = db) =>
  (await query("select tablename from pg_tables where schemaname = 'public'", on)).map(
    (row) => row.tablename,
  );
const columns = async (on = db) =>
  query(
    `select table_name, column_name, udt_name, is_nullable, column_default
     from information_schema.columns where table_schema = 'public' order by 1, 2`,
    on,
  );

/** Runs the callback on an empty database of its own, then drops it. */
async function onEmptyDatabase<T>(run: (on: typeof db) => Promise<T>): Promise<T> {
  const name = `nok_scratch_${randomBytes(6).toString("hex")}`;
  const url = new URL(inject("databaseUrl"));
  await db.execute(sql.raw(`create database ${name}`));
  url.pathname = `/${name}`;
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await run(drizzle(client, { schema: s }) as unknown as typeof db);
  } finally {
    await client.end();
    await db.execute(sql.raw(`drop database ${name} with (force)`));
  }
}

/** The reason Postgres gave. Drizzle wraps it, so the message alone does not name the constraint. */
const refusal = (work: PromiseLike<unknown>) =>
  Promise.resolve(work).then(
    () => "accepted",
    (error: { cause?: { constraint?: string; code?: string } }) =>
      error.cause?.constraint ?? error.cause?.code ?? "unknown",
  );

const PARENT = {
  fullName: "Margaret Ellis",
  dateOfBirth: "1948-03-04",
  primaryLanguage: "English",
};
const token = () => randomUUID();
const newParent = async (on = db) => (await on.insert(s.parents).values(PARENT).returning())[0];
const newUser = async (on = db) =>
  (
    await on
      .insert(s.users)
      .values({ email: `${randomUUID()}@example.com` })
      .returning()
  )[0];
const newCheckin = (parentId: string, localDate: string) => ({
  parentId,
  localDate,
  dueAt: new Date("2026-12-01T17:00:00Z"),
  graceEndsAt: new Date("2026-12-01T19:00:00Z"),
});

async function newFamily(on = db) {
  const parent = await newParent(on);
  const user = await newUser(on);
  const [circle] = await on.insert(s.circles).values({ parentId: parent.id }).returning();
  const [admin, senior] = await on
    .insert(s.memberships)
    .values([
      { circleId: circle.id, userId: user.id, role: "admin", status: "active" },
      { circleId: circle.id, role: "senior", status: "active", linkTokenHash: token() },
    ])
    .returning();
  const [contact] = await on
    .insert(s.emergencyContacts)
    .values({
      parentId: parent.id,
      name: "Ana",
      relationship: "neighbor",
      phone: "+15555550100",
      callOrder: 1,
    })
    .returning();
  const [checkin] = await on
    .insert(s.checkins)
    .values(newCheckin(parent.id, "2026-12-01"))
    .returning();
  return { parent, user, circle, admin, senior, contact, checkin };
}

describe("migrations", () => {
  // Builds a whole database from every migration; a busy CI runner needs more than 5 seconds.
  it(
    "apply to an empty database and create all 17 spec tables plus the 8 extras",
    { timeout: 30_000 },
    async () => {
      await onEmptyDatabase(async (on) => {
        expect(await tables(on)).toEqual([]);
        await migrate(on, { migrationsFolder: MIGRATIONS });
        expect(SPEC_TABLES).toHaveLength(17);
        expect((await tables(on)).sort()).toEqual([...SPEC_TABLES, ...EXTRA_TABLES].sort());
      });
    },
  );

  it("running them again changes nothing", async () => {
    await onEmptyDatabase(async (on) => {
      await migrate(on, { migrationsFolder: MIGRATIONS });
      const before = await columns(on);
      await migrate(on, { migrationsFolder: MIGRATIONS });
      expect(await columns(on)).toEqual(before);
    });
  });

  it("upgrade a database that already has sign-in and people in it, one migration at a time", async () => {
    const journal = JSON.parse(readFileSync(`${MIGRATIONS}/meta/_journal.json`, "utf8")) as {
      entries: unknown[];
    };
    const folder = mkdtempSync(path.join(tmpdir(), "nok-migrations-"));
    cpSync(MIGRATIONS, folder, { recursive: true });
    const only = (count: number) =>
      writeFileSync(
        path.join(folder, "meta/_journal.json"),
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }),
      );
    try {
      await onEmptyDatabase(async (on) => {
        only(1);
        await migrate(on, { migrationsFolder: folder });
        await query("insert into users (email) values ('sarah@example.com')", on);
        for (let count = 2; count <= journal.entries.length; count++) {
          only(count);
          await migrate(on, { migrationsFolder: folder });
        }
        expect(await query("select email from users", on)).toEqual([
          { email: "sarah@example.com" },
        ]);
        expect(await columns(on)).toEqual(await columns());
        const { senior } = await newFamily(on);
        expect(senior.role).toBe("senior");
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("conventions", () => {
  it("every table has a uuid id, and created_at and updated_at with time zone", async () => {
    const all = await columns();
    for (const table of [...SPEC_TABLES, ...EXTRA_TABLES]) {
      const find = (name: string) =>
        all.find((c) => c.table_name === table && c.column_name === name);
      expect(find("id"), table).toMatchObject({
        udt_name: "uuid",
        column_default: "gen_random_uuid()",
      });
      for (const name of ["created_at", "updated_at"]) {
        expect(find(name), table).toMatchObject({
          udt_name: "timestamptz",
          is_nullable: "NO",
          column_default: "now()",
        });
      }
    }
  });

  it("soft delete exists only on parents, and nothing looks like a password or a raw token", async () => {
    const all = await columns();
    const named = (pattern: RegExp) =>
      all.filter((c) => pattern.test(c.column_name)).map((c) => `${c.table_name}.${c.column_name}`);
    expect(named(/deleted/)).toEqual(["parents.deleted_at"]);
    expect(named(/passw|passcode|\bpin\b/)).toEqual([]);
    expect(named(/token/).sort()).toEqual([
      "checkins.prompt_token_hash",
      "magic_link_tokens.token_hash",
      "memberships.invite_token_hash",
      "memberships.link_token_hash",
      "retired_senior_links.token_hash",
      "share_links.token_hash",
    ]);
  });

  it("every parent_id, circle_id and checkin_id has an index that starts with it", async () => {
    const indexed = new Set(
      (
        await query(`select t.relname || '.' || a.attname as c from pg_index i
          join pg_class t on t.oid = i.indrelid join pg_namespace n on n.oid = t.relnamespace
          join pg_attribute a on a.attrelid = t.oid and a.attnum = i.indkey[0] where n.nspname = 'public'`)
      ).map((row) => row.c),
    );
    const needed = (await columns())
      .filter((c) => ["parent_id", "circle_id", "checkin_id"].includes(c.column_name))
      .map((c) => `${c.table_name}.${c.column_name}`);
    expect(needed.length).toBeGreaterThanOrEqual(14);
    expect(needed.filter((column) => !indexed.has(column))).toEqual([]);
  });
});

describe("spec additions", () => {
  it.each([
    ["parents", "pharmacy_name", "text", "YES", null],
    ["parents", "pharmacy_phone", "text", "YES", null],
    ["parents", "preferred_hospital", "text", "YES", null],
    ["parents", "dnr_status", "dnr_status", "NO", "'unknown'::dnr_status"],
    ["parents", "proxy_name", "text", "YES", null],
    ["parents", "proxy_phone", "text", "YES", null],
    ["parents", "checkin_time", "time", "YES", null],
    ["parents", "grace_minutes", "int4", "NO", "120"],
    ["parents", "senior_timezone", "text", "YES", null],
    ["doctors", "after_hours_phone", "text", "YES", null],
    ["memberships", "link_token_hash", "text", "YES", null],
    ["alerts", "membership_id", "uuid", "YES", null],
    ["alerts", "emergency_contact_id", "uuid", "YES", null],
    ["removal_requests", "parent_id", "uuid", "NO", null],
    ["removal_requests", "requested_by_membership_id", "uuid", "NO", null],
    ["removal_requests", "target_membership_id", "uuid", "NO", null],
    ["removal_requests", "status", "removal_status", "NO", "'pending'::removal_status"],
    ["removal_requests", "resolved_at", "timestamptz", "YES", null],
    ["removal_requests", "resolved_by_user_id", "uuid", "YES", null],
  ])("%s.%s", async (table_name, column_name, udt_name, is_nullable, column_default) => {
    expect(await columns()).toContainEqual({
      table_name,
      column_name,
      udt_name,
      is_nullable,
      column_default,
    });
  });

  it("has exactly the approved choices", async () => {
    const rows =
      await query(`select t.typname as name, string_agg(e.enumlabel, ' ' order by e.enumsortorder) as values
      from pg_enum e join pg_type t on t.oid = e.enumtypid group by 1`);
    expect(Object.fromEntries(rows.map((row) => [row.name, row.values]))).toEqual({
      dnr_status: "yes no unknown",
      member_role: "viewer admin senior",
      member_status: "invited active declined removed",
      allergy_severity: "severe moderate mild unknown",
      document_kind: "insurance advance_directive id other photo",
      checkin_status: "pending ok missed",
      checkin_method: "link sms",
      checkin_resolution: "reached_by_phone neighbor_checked false_alarm checked_in_late",
      alert_channel: "push sms email",
      alert_status: "queued sent failed cancelled",
      alert_kind: "miss resolution all_clear",
      removal_status: "pending done dismissed",
      session_kind: "user senior",
      insurance_kind: "medicare medicaid private other",
      senior_door: "link otp day",
    });
  });

  it("has no time zone that a child could set", async () => {
    const zones = (await columns()).filter((c) => /zone|tz/.test(c.column_name));
    // Step 11: the zone each day was run in, and the child's browser zone, kept only as the
    // fallback until the senior's device reports one. Neither is ever chosen by a person.
    expect(zones.map((c) => `${c.table_name}.${c.column_name}`).sort()).toEqual([
      "checkins.time_zone",
      "parents.senior_timezone",
      "parents.setup_timezone",
    ]);
  });
});

// docs/ is private and not in the repository, so this runs only where the owner's files are.
describe.skipIf(!existsSync("docs/spec.md"))("docs/spec.md", () => {
  it("names every column the database has, under the same table", async () => {
    const sections = readFileSync("docs/spec.md", "utf8")
      .split(/^### \d+\. /m)
      .slice(1);
    const spec = new Map(sections.map((text) => [/^\w+/.exec(text)![0], text.split(/^### /m)[0]]));
    expect([...spec.keys()]).toEqual(SPEC_TABLES);
    const common = ["id", "created_at", "updated_at"];
    const missing = (await columns())
      .filter((c) => spec.has(c.table_name) && !common.includes(c.column_name))
      .filter((c) => !spec.get(c.table_name)!.includes(`\`${c.column_name}\``))
      .map((c) => `${c.table_name}.${c.column_name}`);
    expect(missing).toEqual([]);
  });

  it("names no column the database lacks", async () => {
    const all = await columns();
    const labels = new Set(
      (await query("select enumlabel from pg_enum")).map((row) => row.enumlabel),
    );
    const sections = readFileSync("docs/spec.md", "utf8")
      .split(/^### \d+\. /m)
      .slice(1);
    const unknown = sections.flatMap((text) => {
      const table = /^\w+/.exec(text)![0];
      const named = [...text.split(/^### /m)[0].matchAll(/`([a-z0-9_]+)`/g)].map(
        (match) => match[1],
      );
      return named
        .filter(
          (name) =>
            !labels.has(name) && !all.some((c) => c.table_name === table && c.column_name === name),
        )
        .map((name) => `${table}.${name}`);
    });
    expect(unknown).toEqual([]);
  });
});

describe("rules the database enforces", () => {
  it("one check-in per parent per day, however many sweeps run at once", async () => {
    const parent = await newParent();
    const day = newCheckin(parent.id, "2026-12-01");
    expect(await refusal(db.insert(s.checkins).values(day))).toBe("accepted");
    expect(await refusal(db.insert(s.checkins).values(day))).toBe(
      "checkins_parent_id_local_date_unique",
    );

    const next = newCheckin(parent.id, "2026-12-02");
    const sweeps = await Promise.all(
      Array.from({ length: 8 }, () => refusal(db.insert(s.checkins).values(next))),
    );
    expect(sweeps.filter((result) => result === "accepted")).toHaveLength(1);
  });

  it("the same day for another parent, and another day for the same parent, are fine", async () => {
    const [one, two] = [await newParent(), await newParent()];
    await db
      .insert(s.checkins)
      .values([
        newCheckin(one.id, "2026-12-01"),
        newCheckin(two.id, "2026-12-01"),
        newCheckin(one.id, "2026-12-02"),
      ]);
    const days = await db.select().from(s.checkins).where(eq(s.checkins.parentId, one.id));
    expect(days.map((day) => day.localDate).sort()).toEqual(["2026-12-01", "2026-12-02"]);
  });

  it("a share token belongs to one link, which expires in 30 days by default", async () => {
    const parent = await newParent();
    const tokenHash = token();
    const [link] = await db
      .insert(s.shareLinks)
      .values({ parentId: parent.id, tokenHash })
      .returning();
    const days = (link.expiresAt.getTime() - link.createdAt.getTime()) / 86_400_000;
    expect(Math.abs(days - 30)).toBeLessThan(0.1);
    expect(
      await refusal(
        db.insert(s.shareLinks).values({ parentId: (await newParent()).id, tokenHash }),
      ),
    ).toBe("share_links_token_hash_unique");
  });

  it("an alert goes to one recipient, a member or a contact, and only once per kind and channel", async () => {
    const { admin, contact, checkin } = await newFamily();
    const alert = { checkinId: checkin.id, channel: "sms" as const };
    const send = (to: object) => refusal(db.insert(s.alerts).values({ ...alert, ...to }));
    expect(await send({ membershipId: admin.id })).toBe("accepted");
    expect(await send({ emergencyContactId: contact.id })).toBe("accepted");
    expect(await send({ membershipId: admin.id, emergencyContactId: contact.id })).toBe(
      "alerts_one_recipient",
    );
    // Step 13: the sweep can run again without ever sending the same message twice.
    expect(await send({ membershipId: admin.id })).toBe("alerts_once_per_member");
    expect(await send({ emergencyContactId: contact.id })).toBe("alerts_once_per_contact");
    expect(await send({ membershipId: admin.id, kind: "resolution" })).toBe("accepted");
  });

  it("the record of an alert keeps who was told, even after that person is deleted (Step 13)", async () => {
    const { admin, contact, checkin } = await newFamily();
    await db.insert(s.alerts).values([
      { checkinId: checkin.id, channel: "sms", membershipId: admin.id, recipientName: "Sarah" },
      {
        checkinId: checkin.id,
        channel: "sms",
        emergencyContactId: contact.id,
        recipientName: "Ana",
      },
    ]);
    expect(await refusal(db.delete(s.memberships).where(eq(s.memberships.id, admin.id)))).toBe(
      "accepted",
    );
    expect(
      await refusal(db.delete(s.emergencyContacts).where(eq(s.emergencyContacts.id, contact.id))),
    ).toBe("accepted");
    const kept = await db.select().from(s.alerts).where(eq(s.alerts.checkinId, checkin.id));
    expect(kept.map((a) => [a.recipientName, a.membershipId, a.emergencyContactId]).sort()).toEqual(
      [
        ["Ana", null, null],
        ["Sarah", null, null],
      ],
    );
  });

  it("the senior never has an account, and nobody else is active without one", async () => {
    const { circle } = await newFamily();
    const user = await newUser();
    const join = (row: Omit<typeof s.memberships.$inferInsert, "circleId">) =>
      refusal(db.insert(s.memberships).values({ circleId: circle.id, ...row }));
    expect(await join({ role: "senior", userId: user.id })).toBe("memberships_senior_has_no_user");
    expect(await join({ role: "viewer", status: "active" })).toBe("memberships_active_has_user");
    expect(await join({ role: "viewer", invitedName: "Cousin Ana" })).toBe("accepted");
    expect(await join({ role: "viewer", userId: user.id, status: "active" })).toBe("accepted");
    expect(await join({ role: "admin", userId: user.id })).toBe(
      "memberships_circle_id_user_id_unique",
    );
  });

  it("a new membership is an invite, not access", async () => {
    const { circle } = await newFamily();
    const [row] = await db
      .insert(s.memberships)
      .values({ circleId: circle.id, role: "admin" })
      .returning();
    expect(row.status).toBe("invited");
  });

  it("a session is a person or a senior, never both and never neither", async () => {
    const { user, senior } = await newFamily();
    const expiresAt = new Date();
    const add = (row: object) => refusal(db.insert(s.sessions).values({ expiresAt, ...row }));
    const door = { membershipId: senior.id, door: "link" as const, doorHash: "h" };
    expect(await add({ kind: "user", userId: user.id })).toBe("accepted");
    expect(await add({ kind: "senior", ...door })).toBe("accepted");
    for (const bad of [
      { kind: "user" },
      { kind: "senior" },
      { kind: "user", userId: user.id, ...door },
      { kind: "user", userId: user.id, membershipId: senior.id },
      { kind: "senior", userId: user.id, ...door },
      { kind: "senior", membershipId: senior.id, door: "link" },
      { kind: "senior", door: "link", doorHash: "h" },
    ]) {
      expect(await add(bad), JSON.stringify(bad)).toBe("sessions_one_kind");
    }
  });

  it("a personal link belongs to one senior", async () => {
    const [one, two] = [await newFamily(), await newFamily()];
    expect(
      await refusal(
        db
          .update(s.memberships)
          .set({ linkTokenHash: one.senior.linkTokenHash })
          .where(eq(s.memberships.id, two.senior.id)),
      ),
    ).toBe("memberships_link_token_hash_unique");
  });

  it("an unknown DNR and an unknown allergy severity are stated as unknown", async () => {
    const parent = await newParent();
    const [allergy] = await db
      .insert(s.allergies)
      .values({ parentId: parent.id, allergen: "Penicillin" })
      .returning();
    expect([parent.dnrStatus, allergy.severity]).toEqual(["unknown", "unknown"]);
  });
});

describe("deleting", () => {
  async function fullFamily(on = db) {
    const family = await newFamily(on);
    const parentId = family.parent.id;
    const [photo] = await on
      .insert(s.documents)
      .values({
        parentId,
        title: "Photo",
        kind: "photo",
        storageKey: "k",
        contentType: "image/png",
        sizeBytes: 1,
        uploadedByUserId: family.user.id,
      })
      .returning();
    await on.update(s.parents).set({ photoDocumentId: photo.id }).where(eq(s.parents.id, parentId));
    const [doctor] = await on
      .insert(s.doctors)
      .values({ parentId, name: "Dr. Patel", officePhone: "1" })
      .returning();
    await on.insert(s.conditions).values({ parentId, name: "Type 2 diabetes" });
    await on.insert(s.allergies).values({ parentId, allergen: "Penicillin" });
    await on
      .insert(s.medications)
      .values({ parentId, name: "Warfarin", dose: "5 mg", schedule: "Night", doctorId: doctor.id });
    await on
      .insert(s.insurance)
      .values({ parentId, planName: "Medicare", frontDocumentId: photo.id });
    await on.insert(s.alerts).values([
      { checkinId: family.checkin.id, channel: "sms", membershipId: family.admin.id },
      { checkinId: family.checkin.id, channel: "email", emergencyContactId: family.contact.id },
    ]);
    const [link] = await on
      .insert(s.shareLinks)
      .values({ parentId, tokenHash: token(), createdByUserId: family.user.id })
      .returning();
    await on.insert(s.auditLog).values({ parentId, action: "card.viewed", shareLinkId: link.id });
    await on.insert(s.removalRequests).values({
      parentId,
      requestedByMembershipId: family.senior.id,
      targetMembershipId: family.admin.id,
    });
    return family;
  }

  it("a parent takes everything of theirs, leaves other families whole, and keeps the one audit line", async () => {
    await onEmptyDatabase(async (on) => {
      await migrate(on, { migrationsFolder: MIGRATIONS });
      const owned = SPEC_TABLES.filter((table) => !["users", "subscriptions"].includes(table));
      const counts = async () => {
        const found: Record<string, number> = {};
        for (const table of owned) {
          found[table] = Number((await query(`select count(*) from ${table}`, on))[0].count);
        }
        return found;
      };

      await fullFamily(on);
      const one = await counts();
      expect(owned.filter((table) => one[table] === 0)).toEqual([]);

      const gone = await fullFamily(on);
      await on.insert(s.auditLog).values({ action: "parent.deleted" });
      await on.delete(s.parents).where(eq(s.parents.id, gone.parent.id));
      expect(await counts()).toEqual({ ...one, audit_log: one.audit_log + 1 });
    });
  });

  it("an account leaves the family’s records in place, without the name", async () => {
    const { parent } = await newFamily();
    const user = await newUser();
    await db
      .insert(s.auditLog)
      .values({ parentId: parent.id, action: "card.edited", actorUserId: user.id });
    await db.delete(s.users).where(eq(s.users.id, user.id));
    const [line] = await db.select().from(s.auditLog).where(eq(s.auditLog.parentId, parent.id));
    expect(line).toMatchObject({ action: "card.edited", actorUserId: null });
  });
});
