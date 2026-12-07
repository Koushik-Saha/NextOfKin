import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as deleteAccountRoute } from "@/app/api/v1/account/route";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { DELETE as deleteRoute } from "@/app/api/v1/parents/[id]/route";
import { GET as cardRoute } from "@/app/api/v1/parents/[id]/emergency-card/route";
import { GET as jsonRoute } from "@/app/api/v1/parents/[id]/export.json/route";
import * as linksRoute from "@/app/api/v1/parents/[id]/share-links/route";
import { GET as publicRoute } from "@/app/api/v1/share/[token]/route";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import type { Email } from "@/lib/email";
import { localStorage } from "@/lib/storage";
import { activityTime } from "@/components/settings/format";
import { deleteParent, lastAdminMessage, PURGE_DAYS, purgeDeletedParents } from "@/server/deletion";
import { LARGE_EXPORT_DOCUMENTS } from "@/server/exports";
import { runCheckinSweep } from "@/server/jobs/checkin-sweep";
import { jar } from "../support/cookie-jar";

vi.mock("next/headers", () => ({ cookies: async () => jar }));
const mail = vi.hoisted(() => ({ sent: [] as Email[] }));
vi.mock("@/lib/email", () => ({
  sendEmail: async (email: Email) => void mail.sent.push(email),
}));
// The emailed export runs after the answer; here, "after" is a promise the test can wait for.
const later = vi.hoisted(() => ({ work: [] as Promise<unknown>[] }));
vi.mock("next/server", async (actual) => ({
  ...(await actual<object>()),
  after: (task: () => Promise<unknown>) => void later.work.push(task()),
}));

const db = getDb();
const DAY = 86_400_000;
const CONFIRM = "Type DELETE to confirm.";
beforeEach(() => {
  jar.clear();
  mail.sent = [];
  later.work = [];
});

const ctx = <T>(params: T) => ({ params: Promise.resolve(params) }) as never;
const body = (value: unknown) =>
  new Request("http://localhost/x", {
    method: "DELETE",
    body: value === undefined ? undefined : JSON.stringify(value),
  });

async function account(name = "Sarah") {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName: name, phone: "+12135550199" })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  const cookie = jar.value;
  return { user, as: () => void (jar.value = cookie) };
}

async function family(name = "Margaret Ellis") {
  const sarah = await account();
  const response = await createRoute(
    new Request("http://localhost/x", {
      method: "POST",
      body: JSON.stringify({
        fullName: name,
        dateOfBirth: "1948-03-04",
        primaryLanguage: "English",
      }),
    }),
  );
  const { id } = (await response.json()) as { id: string };
  const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  return { id, circleId: circle.id, sarah };
}

async function shareLink(id: string) {
  const response = await linksRoute.POST(
    new Request("http://localhost/x", { method: "POST", body: "{}" }),
    ctx({ id }),
  );
  return (await response.json()) as { id: string; token: string };
}
const opens = async (token: string) =>
  (await publicRoute(new Request("http://localhost/x"), ctx({ token }))).status;

/** Something in every table a parent owns, with real files in storage. */
async function fill(id: string, circleId: string, userId: string) {
  const key = `parents/${id}/${randomUUID()}`;
  await localStorage.write(key, new Uint8Array([1, 2, 3]), "image/png");
  const orphan = `parents/${id}/${randomUUID()}`;
  await localStorage.write(orphan, new Uint8Array([4]), "image/png");
  const [doc] = await db
    .insert(s.documents)
    .values({
      parentId: id,
      title: "Photo",
      kind: "photo",
      storageKey: key,
      contentType: "image/png",
      sizeBytes: 3,
    })
    .returning();
  await db.update(s.parents).set({ photoDocumentId: doc.id }).where(eq(s.parents.id, id));
  await db.insert(s.medications).values({
    parentId: id,
    name: "Lisinopril",
    dose: "10 mg",
    schedule: "Morning",
    bottleDocumentId: doc.id,
  });
  await db.insert(s.allergies).values({ parentId: id, allergen: "Penicillin" });
  await db.insert(s.conditions).values({ parentId: id, name: "Diabetes" });
  await db.insert(s.doctors).values({ parentId: id, name: "Patel", officePhone: "+12135550101" });
  await db
    .insert(s.insurance)
    .values({ parentId: id, planName: "Medicare", frontDocumentId: doc.id });
  const [contact] = await db
    .insert(s.emergencyContacts)
    .values({
      parentId: id,
      name: "Tom",
      relationship: "neighbor",
      phone: "+12135550107",
      callOrder: 1,
    })
    .returning();
  const [admin] = await db
    .select()
    .from(s.memberships)
    .where(and(eq(s.memberships.circleId, circleId), eq(s.memberships.userId, userId)));
  const [senior] = await db
    .select()
    .from(s.memberships)
    .where(and(eq(s.memberships.circleId, circleId), eq(s.memberships.role, "senior")));
  await db.insert(s.notificationPreferences).values([
    { membershipId: admin.id, channel: "email", enabled: false },
    { emergencyContactId: contact.id, channel: "sms", enabled: true },
  ]);
  await db.insert(s.sessions).values({
    kind: "senior",
    membershipId: senior.id,
    door: "link",
    doorHash: randomUUID(),
    expiresAt: new Date(Date.now() + DAY),
  });
  await db
    .insert(s.retiredSeniorLinks)
    .values({ membershipId: senior.id, tokenHash: randomUUID() });
  await db.insert(s.removalRequests).values({
    parentId: id,
    requestedByMembershipId: senior.id,
    targetMembershipId: admin.id,
  });
  // Step 24: a text that checked her in is remembered by Twilio's message id.
  await db.insert(s.smsInbound).values({ parentId: id, messageSid: `SM${randomUUID()}` });
  const [checkin] = await db
    .insert(s.checkins)
    .values({
      parentId: id,
      localDate: "2026-12-01",
      status: "missed",
      dueAt: new Date(),
      graceEndsAt: new Date(),
    })
    .returning();
  await db.insert(s.alerts).values([
    { checkinId: checkin.id, membershipId: admin.id, channel: "email", status: "queued" },
    { checkinId: checkin.id, emergencyContactId: contact.id, channel: "sms", status: "sent" },
  ]);
  return { key, orphan, checkin };
}

/** Rows that still belong to a parent, in every table that has a parent_id, plus the rest. */
async function rowsOf(id: string, circleId: string) {
  const tables = await db.execute<{ table_name: string }>(
    sql`select table_name from information_schema.columns where column_name = 'parent_id' and table_schema = 'public' order by table_name`,
  );
  const counts: Record<string, number> = {};
  for (const { table_name } of tables.rows) {
    const [row] = (
      await db.execute<{ n: number }>(
        sql`select count(*)::int as n from ${sql.identifier(table_name)} where parent_id = ${id}`,
      )
    ).rows;
    counts[table_name] = row.n;
  }
  const [extra] = (
    await db.execute<{
      parents: number;
      memberships: number;
      sessions: number;
      retired: number;
      prefs: number;
      alerts: number;
    }>(sql`
      select (select count(*)::int from parents where id = ${id}) as parents,
             (select count(*)::int from memberships where circle_id = ${circleId}) as memberships,
             (select count(*)::int from sessions where membership_id in (select id from memberships where circle_id = ${circleId})) as sessions,
             (select count(*)::int from retired_senior_links where membership_id in (select id from memberships where circle_id = ${circleId})) as retired,
             (select count(*)::int from notification_preferences where membership_id in (select id from memberships where circle_id = ${circleId})
                or emergency_contact_id in (select id from emergency_contacts where parent_id = ${id})) as prefs,
             (select count(*)::int from alerts where checkin_id in (select id from checkins where parent_id = ${id})) as alerts`)
  ).rows;
  return { ...counts, ...extra };
}

describe("DELETE /parents/:id", () => {
  it("refuses anything but exactly {confirm: DELETE}, and changes nothing", async () => {
    const f = await family();
    const link = await shareLink(f.id);
    for (const wrong of [
      undefined,
      {},
      { confirm: "delete" },
      { confirm: "DELETE " },
      { confirm: true },
      { confirm: "DELETE", also: 1 },
      "DELETE",
      ["DELETE"],
    ]) {
      const response = await deleteRoute(body(wrong), ctx({ id: f.id }));
      expect(response.status, JSON.stringify(wrong)).toBe(422);
      expect(await response.json()).toEqual({ error: "invalid", fields: { confirm: CONFIRM } });
    }
    const [parent] = await db.select().from(s.parents).where(eq(s.parents.id, f.id));
    expect(parent.deletedAt).toBeNull();
    expect(await opens(link.token)).toBe(200);
    expect((await cardRoute(new Request("http://x/"), ctx({ id: f.id }))).status).toBe(200);
  });

  it("is for Admins only", async () => {
    const f = await family();
    const viewer = await account("David");
    await db
      .insert(s.memberships)
      .values({ circleId: f.circleId, userId: viewer.user.id, role: "viewer", status: "active" });
    expect((await deleteRoute(body({ confirm: "DELETE" }), ctx({ id: f.id }))).status).toBe(403);
    jar.clear();
    expect((await deleteRoute(body({ confirm: "DELETE" }), ctx({ id: f.id }))).status).toBe(401);
  });

  it("kills every share link at once, hides the profile, and logs it until the purge", async () => {
    const f = await family();
    const a = await shareLink(f.id);
    const b = await shareLink(f.id);
    const { checkin } = await fill(f.id, f.circleId, f.sarah.user.id);
    const before = Date.now();
    const response = await deleteRoute(body({ confirm: "DELETE" }), ctx({ id: f.id }));
    expect(response.status).toBe(200);
    const { purgeAt } = (await response.json()) as { purgeAt: string };
    expect(Date.parse(purgeAt) - before).toBeGreaterThanOrEqual(PURGE_DAYS * DAY);
    expect(Date.parse(purgeAt) - Date.now()).toBeLessThanOrEqual(PURGE_DAYS * DAY);

    // Within the window: every link is dead, and the rows say so.
    expect(await opens(a.token)).toBe(404);
    expect(await opens(b.token)).toBe(404);
    const links = await db.select().from(s.shareLinks).where(eq(s.shareLinks.parentId, f.id));
    expect(links.every((link) => link.revokedAt !== null)).toBe(true);
    // Nobody in the family can reach it, and it can't be deleted twice.
    expect((await cardRoute(new Request("http://x/"), ctx({ id: f.id }))).status).toBe(403);
    expect((await deleteRoute(body({ confirm: "DELETE" }), ctx({ id: f.id }))).status).toBe(403);
    // No miss alert still waiting goes out; the senior's sessions end.
    const alerts = await db.select().from(s.alerts).where(eq(s.alerts.checkinId, checkin.id));
    expect(alerts.map((alert) => alert.status).sort()).toEqual(["cancelled", "sent"]);
    const seniors = await db.select().from(s.sessions).where(eq(s.sessions.kind, "senior"));
    expect(seniors.filter((row) => row.revokedAt === null)).toEqual([]);
    const logged = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, f.id), eq(s.auditLog.action, "parent.deleted")));
    expect(logged).toMatchObject([{ actorUserId: f.sarah.user.id, details: { purgeAt } }]);
  });
});

describe("the purge", () => {
  it("erases every row and file of that parent after 30 days, and leaves others alone", async () => {
    const gone = await family();
    const kept = await family("Walter Price");
    const goneFiles = await fill(gone.id, gone.circleId, gone.sarah.user.id);
    kept.sarah.as();
    const keptFiles = await fill(kept.id, kept.circleId, kept.sarah.user.id);
    await shareLink(kept.id);
    gone.sarah.as();
    await shareLink(gone.id);
    const export_ = `parents/${gone.id}/exports/${randomUUID()}`;
    await localStorage.write(export_, new Uint8Array([9]), "application/json");
    const keptBefore = await rowsOf(kept.id, kept.circleId);

    // Deleted on a fixed day in the past, so the faked clock below touches nothing else.
    const deletedAt = new Date("2020-01-01T12:00:00Z");
    await deleteParent(gone.id, gone.sarah.user, deletedAt);

    // Day 29: still there, and the deletion is still in its log.
    expect(await purgeDeletedParents(new Date(deletedAt.getTime() + 29 * DAY))).toBe(0);
    expect(
      await db
        .select()
        .from(s.auditLog)
        .where(and(eq(s.auditLog.parentId, gone.id), eq(s.auditLog.action, "parent.deleted"))),
    ).toHaveLength(1);
    expect(existsSync(path.join(process.env.STORAGE_LOCAL_DIR!, goneFiles.key))).toBe(true);

    // Day 30, through the sweep's job runner.
    const day30 = new Date(deletedAt.getTime() + PURGE_DAYS * DAY);
    expect((await runCheckinSweep(day30)).purged).toBe(1);

    const left = await rowsOf(gone.id, gone.circleId);
    expect(Object.values(left).every((n) => n === 0)).toBe(true);
    expect(Object.keys(left)).toEqual(
      expect.arrayContaining([
        "audit_log",
        "documents",
        "medications",
        "share_links",
        "checkins",
        "circles",
        "sms_inbound",
      ]),
    );
    for (const file of [goneFiles.key, goneFiles.orphan, export_])
      expect(existsSync(path.join(process.env.STORAGE_LOCAL_DIR!, file))).toBe(false);

    // The one line that stays: a profile was deleted, on this date. No name, no id.
    const kept_ = await db
      .select()
      .from(s.auditLog)
      .where(eq(s.auditLog.action, "profile.deleted"));
    expect(kept_).toMatchObject([
      {
        parentId: null,
        actorUserId: null,
        details: { deletedOn: "2020-01-01", purgedOn: "2020-01-31" },
      },
    ]);
    expect(JSON.stringify(kept_)).not.toContain("Margaret");

    // The other family is untouched: same rows, same files, and the admin's account is still there.
    expect(await rowsOf(kept.id, kept.circleId)).toEqual(keptBefore);
    for (const file of [keptFiles.key, keptFiles.orphan])
      expect(readFileSync(path.join(process.env.STORAGE_LOCAL_DIR!, file)).length).toBeGreaterThan(
        0,
      );
    expect(await db.select().from(s.users).where(eq(s.users.id, gone.sarah.user.id))).toHaveLength(
      1,
    );

    // Running it again finds nothing.
    expect(await purgeDeletedParents(new Date(day30.getTime() + DAY))).toBe(0);
  });
});

describe("DELETE /account", () => {
  it("is refused, in plain words, for the only Admin of a live profile", async () => {
    const f = await family();
    const wrong = await deleteAccountRoute(body({ confirm: "Delete" }));
    expect(wrong.status).toBe(422);
    expect(await wrong.json()).toEqual({ error: "invalid", fields: { confirm: CONFIRM } });

    const response = await deleteAccountRoute(body({ confirm: "DELETE" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "last_admin",
      message:
        "You’re the only Admin for Margaret Ellis’s profile. Make someone else an Admin, or delete the profile, before you delete your account.",
    });
    expect(await db.select().from(s.users).where(eq(s.users.id, f.sarah.user.id))).toHaveLength(1);
    expect(lastAdminMessage(["A B", "C D"])).toBe(
      "You’re the only Admin for these profiles: A B, C D. Make someone else an Admin, or delete the profile, before you delete your account.",
    );
  });

  it("with another Admin, removes the person and everything that is only theirs", async () => {
    const f = await family();
    await fill(f.id, f.circleId, f.sarah.user.id);
    const ann = await account("Ann");
    await db
      .insert(s.memberships)
      .values({ circleId: f.circleId, userId: ann.user.id, role: "admin", status: "active" });
    f.sarah.as();
    await db.insert(s.pushSubscriptions).values({
      userId: f.sarah.user.id,
      endpoint: `https://push.example/${randomUUID()}`,
      p256dh: "k",
      auth: "a",
    });
    await db
      .update(s.parents)
      .set({ cardUpdatedByUserId: f.sarah.user.id })
      .where(eq(s.parents.id, f.id));

    const response = await deleteAccountRoute(body({ confirm: "DELETE" }));
    expect(response.status).toBe(204);
    const id = f.sarah.user.id;
    expect(await db.select().from(s.users).where(eq(s.users.id, id))).toEqual([]);
    expect(await db.select().from(s.memberships).where(eq(s.memberships.userId, id))).toEqual([]);
    expect(await db.select().from(s.sessions).where(eq(s.sessions.userId, id))).toEqual([]);
    expect(
      await db.select().from(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, id)),
    ).toEqual([]);
    // Signed out here too.
    expect(jar.value).toBeFalsy();
    // The family carries on with Ann; what Sarah did is kept as "someone".
    ann.as();
    expect((await cardRoute(new Request("http://x/"), ctx({ id: f.id }))).status).toBe(200);
    const [parent] = await db.select().from(s.parents).where(eq(s.parents.id, f.id));
    expect(parent.cardUpdatedByUserId).toBeNull();
    expect(
      await db
        .select()
        .from(s.auditLog)
        .where(and(eq(s.auditLog.parentId, f.id), eq(s.auditLog.action, "member.account_deleted"))),
    ).toHaveLength(1);
  });

  it("is allowed once the only profile they run is deleted", async () => {
    const f = await family();
    await deleteRoute(body({ confirm: "DELETE" }), ctx({ id: f.id }));
    expect((await deleteAccountRoute(body({ confirm: "DELETE" }))).status).toBe(204);
  });
});

describe("a large export is emailed as a link", () => {
  it("answers at once, then emails a 24-hour signed link to the file, never the data", async () => {
    const f = await family();
    await db.insert(s.documents).values(
      Array.from({ length: LARGE_EXPORT_DOCUMENTS + 1 }, (_, i) => ({
        parentId: f.id,
        title: `Paper ${i}`,
        kind: "other" as const,
        storageKey: `parents/${f.id}/${randomUUID()}`,
        contentType: "application/pdf",
        sizeBytes: 3,
      })),
    );
    const response = await jsonRoute(new Request("http://localhost/x"), ctx({ id: f.id }));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ emailed: true, email: f.sarah.user.email });
    await Promise.all(later.work);

    expect(mail.sent).toHaveLength(1);
    const [email] = mail.sent;
    expect(email.to).toBe(f.sarah.user.email);
    expect(email.subject).toBe("Your NextOfKin export for Margaret Ellis");
    expect(email.text).toMatch(
      /The link works until \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC, then stops\./,
    );
    expect(email.text).not.toContain("1948-03-04");
    const link = new URL(/^http\S+$/m.exec(email.text)![0]);
    expect(link.origin).toBe("http://localhost:3000");
    const key = link.pathname.replace("/api/dev/storage/", "");
    expect(key).toMatch(new RegExp(`^parents/${f.id}/exports/[0-9a-f-]{36}$`));
    const expires = Number(link.searchParams.get("expires"));
    expect(expires - Date.now()).toBeGreaterThan(23.9 * 3600_000);
    expect(
      localStorage.verify(
        "GET",
        key,
        link.searchParams.get("expires"),
        link.searchParams.get("sig"),
      ),
    ).toBe(true);
    const file = JSON.parse((await localStorage.read(key)).body.toString());
    expect(file.documents).toHaveLength(LARGE_EXPORT_DOCUMENTS + 1);
    expect(file.notes.documents).toMatch(/24 hours after this export/);
    expect(JSON.stringify(file)).not.toMatch(/hash"\s*:/i);
  });

  it("a small export is still the file itself", async () => {
    const f = await family();
    const response = await jsonRoute(new Request("http://localhost/x"), ctx({ id: f.id }));
    expect(response.status).toBe(200);
    expect(mail.sent).toEqual([]);
  });
});

describe("S14 activity times", () => {
  const now = new Date("2026-12-09T03:00:00Z");
  it("say the weekday and time within the week, else the date", () => {
    expect(activityTime(new Date("2026-12-08T22:42:00Z"), "America/Denver", now)).toBe(
      "Tue 3:42 PM",
    );
    expect(activityTime(new Date("2026-11-29T18:00:00Z"), "America/Denver", now)).toBe("Nov 29");
  });
});
