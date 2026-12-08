import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import * as settingsRoute from "@/app/api/v1/parents/[id]/checkin-settings/route";
import { POST as testAlertRoute } from "@/app/api/v1/parents/[id]/checkin-settings/test-alert/route";
import { GET as historyRoute } from "@/app/api/v1/parents/[id]/checkins/route";
import { PUT as preferenceRoute } from "@/app/api/v1/parents/[id]/notification-preferences/route";
import * as contactsList from "@/app/api/v1/parents/[id]/emergency-contacts/route";
import { POST as sweepRoute } from "@/app/api/v1/jobs/checkin-sweep/route";
import { PATCH as mePatch } from "@/app/api/v1/me/route";
import * as s from "@/db/schema";
import { createSession, requireSenior, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { alertRoutes } from "@/server/checkin-settings";
import {
  createTodaysCheckins,
  PROMPT_ATTEMPTS,
  promptText,
  sendDuePrompts,
} from "@/server/checkins";
import { runCheckinSweep } from "@/server/jobs/checkin-sweep";
import { dayLinkAlive, openDayLink } from "@/server/senior";
import { nextDate, zonedDate, zonedMoment } from "@/server/zoned-time";
import { jar } from "../support/cookie-jar";

const { sendSms, sendEmail } = vi.hoisted(() => ({ sendSms: vi.fn(), sendEmail: vi.fn() }));
vi.mock("@/lib/twilio", () => ({ sendSms }));
vi.mock("@/lib/email", () => ({ sendEmail }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const MINUTE = 60_000;

beforeEach(() => {
  jar.clear();
  sendSms.mockReset();
  sendEmail.mockReset();
});
afterEach(() => vi.useRealTimers());

const req = (method: string, body?: unknown, headers?: Record<string, string>) =>
  new Request("http://localhost/x", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });
type Handler = (request: Request, context: ReturnType<typeof ctx>) => Promise<Response>;
const call = (handler: unknown, method: string, params: object, body?: unknown) =>
  (handler as Handler)(req(method, body), ctx(params));

async function signIn(displayName = "Sarah") {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  return user;
}

let nextPhone = 1000;
/** Margaret, checking in at 9:00 on her own clock in this zone, with her own phone for the text. */
async function margaret(zone: string | null, extra: Partial<typeof s.parents.$inferInsert> = {}) {
  const user = await signIn();
  const response = await createRoute(
    req("POST", {
      fullName: "Margaret Ellis",
      dateOfBirth: "1948-03-04",
      primaryLanguage: "English",
    }),
  );
  const { id } = (await response.json()) as { id: string };
  await db
    .update(s.parents)
    .set({
      checkinTime: "09:00",
      graceMinutes: 120,
      seniorTimezone: zone,
      phone: `+1213556${nextPhone++}`,
      ...extra,
    })
    .where(eq(s.parents.id, id));
  const [row] = await db
    .select({ phone: s.parents.phone })
    .from(s.parents)
    .where(eq(s.parents.id, id));
  return { id, user, phone: row.phone! };
}
const rows = (id: string) => db.select().from(s.checkins).where(eq(s.checkins.parentId, id));
/** Only this test's parent: other tests' rows share the database. */
const textsTo = (phone: string) => sendSms.mock.calls.filter(([sms]) => sms.to === phone);

describe("the senior's calendar (decision Q7)", () => {
  it("turns a local date and time into the right moment, on both sides of daylight saving", () => {
    expect(zonedMoment("2026-12-04", "09:00", "America/New_York").toISOString()).toBe(
      "2026-12-04T14:00:00.000Z",
    );
    expect(zonedMoment("2026-07-04", "09:00", "America/New_York").toISOString()).toBe(
      "2026-07-04T13:00:00.000Z",
    );
    // The day clocks spring forward, and the day before.
    expect(zonedMoment("2026-03-07", "09:00", "America/New_York").toISOString()).toBe(
      "2026-03-07T14:00:00.000Z",
    );
    expect(zonedMoment("2026-03-08", "09:00", "America/New_York").toISOString()).toBe(
      "2026-03-08T13:00:00.000Z",
    );
    expect(zonedMoment("2026-12-04", "09:00", "Asia/Kolkata").toISOString()).toBe(
      "2026-12-04T03:30:00.000Z",
    );
    expect(zonedDate(new Date("2026-12-05T04:30:00Z"), "America/New_York")).toBe("2026-12-04");
    expect(nextDate("2026-12-31")).toBe("2027-01-01");
    expect(nextDate("2028-02-28")).toBe("2028-02-29");
  });
});

describe("phase 1: today's row", () => {
  it("lands on the senior's local date, not the server's, ahead of UTC", async () => {
    const { id } = await margaret("Pacific/Auckland", { checkinTime: "10:00" });
    // 20:00 UTC on Dec 4 is 09:00 on Dec 5 in Auckland (UTC+13 in summer).
    await createTodaysCheckins(new Date("2026-12-04T20:00:00Z"));
    const [row] = await rows(id);
    expect(row).toMatchObject({ localDate: "2026-12-05", timeZone: "Pacific/Auckland" });
    expect(row.dueAt.toISOString()).toBe("2026-12-04T21:00:00.000Z");
    expect(row.graceEndsAt.toISOString()).toBe("2026-12-04T23:00:00.000Z");
  });

  it("and behind UTC", async () => {
    const { id } = await margaret("America/Los_Angeles", { checkinTime: "21:00" });
    // 03:00 UTC on Dec 5 is still 19:00 on Dec 4 in Los Angeles.
    await createTodaysCheckins(new Date("2026-12-05T03:00:00Z"));
    const [row] = await rows(id);
    expect(row.localDate).toBe("2026-12-04");
    expect(row.dueAt.toISOString()).toBe("2026-12-05T05:00:00.000Z");
  });

  it("falls back to the setup time zone, and says so in the audit log; never assumes UTC", async () => {
    const { id } = await margaret(null, { setupTimezone: "America/Chicago" });
    await createTodaysCheckins(new Date("2026-12-04T13:00:00Z"));
    const [row] = await rows(id);
    expect(row).toMatchObject({ localDate: "2026-12-04", timeZone: "America/Chicago" });
    expect(row.dueAt.toISOString()).toBe("2026-12-04T15:00:00.000Z");
    const flagged = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, id), eq(s.auditLog.action, "checkin.timezone_assumed")));
    expect(flagged).toHaveLength(1);
    expect(flagged[0].details).toEqual({ timeZone: "America/Chicago", localDate: "2026-12-04" });

    // 08:00 UTC would still be before a 9:00 check-in if UTC were wrongly assumed.
    const none = await margaret(null, { setupTimezone: null });
    await createTodaysCheckins(new Date("2026-12-04T08:00:00Z"));
    expect(await rows(none.id)).toEqual([]);
  });

  it("does not create a day that is already over when first seen", async () => {
    const { id } = await margaret("America/New_York");
    // 11:30 New York: past 9:00 + 2 hours of grace.
    await createTodaysCheckins(new Date("2026-12-04T16:30:00Z"));
    expect(await rows(id)).toEqual([]);
  });

  it("skips a parent whose check-in isn't set up, or who was deleted", async () => {
    const off = await margaret("America/New_York", { checkinTime: null });
    const gone = await margaret("America/New_York", { deletedAt: new Date() });
    await createTodaysCheckins(new Date("2026-12-04T13:00:00Z"));
    expect(await rows(off.id)).toEqual([]);
    expect(await rows(gone.id)).toEqual([]);
  });
});

describe("the sweep (acceptance): 9:00 AM on the senior's clock", () => {
  it("run three times, it makes one row and sends exactly one text", async () => {
    const { id, phone } = await margaret("America/New_York");
    const nine = new Date("2026-12-04T14:00:00Z");
    for (let run = 0; run < 3; run += 1) await runCheckinSweep(nine);
    await runCheckinSweep(new Date(nine.getTime() + 5 * MINUTE));
    expect(await rows(id)).toHaveLength(1);
    const texts = textsTo(phone);
    expect(texts).toHaveLength(1);
    expect(texts[0][0].body).toMatch(
      /^Good morning Margaret — tap to tell your family you’re okay: http:\/\/localhost:3000\/senior\/d\/[A-Za-z0-9_-]{43}$/,
    );
    const [row] = await rows(id);
    expect(row.promptSentAt?.toISOString()).toBe(nine.toISOString());
    expect(row.promptAttempts).toBe(1);
  });

  it("three sweeps at once still send one text", async () => {
    const { phone } = await margaret("America/New_York");
    const nine = new Date("2026-12-04T14:00:00Z");
    await Promise.all([runCheckinSweep(nine), runCheckinSweep(nine), runCheckinSweep(nine)]);
    // And three text-sending passes at the very same moment, on a row that is already there.
    const tenAfter = await margaret("America/New_York", { checkinTime: "09:10" });
    const nineTen = new Date("2026-12-04T14:10:00Z");
    await createTodaysCheckins(nineTen);
    await Promise.all([sendDuePrompts(nineTen), sendDuePrompts(nineTen), sendDuePrompts(nineTen)]);
    expect(textsTo(tenAfter.phone)).toHaveLength(1);
    expect(textsTo(phone)).toHaveLength(1);
  });

  it("sends nothing before 9:00, after the grace window, or once she has checked in", async () => {
    const { id, phone } = await margaret("America/New_York");
    await runCheckinSweep(new Date("2026-12-04T13:59:00Z"));
    expect(textsTo(phone)).toHaveLength(0);
    await db.update(s.checkins).set({ status: "ok" }).where(eq(s.checkins.parentId, id));
    await runCheckinSweep(new Date("2026-12-04T14:00:00Z"));
    expect(textsTo(phone)).toHaveLength(0);
    await db.update(s.checkins).set({ status: "pending" }).where(eq(s.checkins.parentId, id));
    await runCheckinSweep(new Date("2026-12-04T16:00:00Z"));
    expect(textsTo(phone)).toHaveLength(0);
  });

  it("sends nothing when the text is turned off, or there's no phone", async () => {
    await margaret("America/New_York", { smsPromptEnabled: false, phone: "+12135550188" });
    await margaret("America/New_York", { phone: null });
    await runCheckinSweep(new Date("2026-12-04T14:00:00Z"));
    expect(textsTo("+12135550188")).toHaveLength(0);
  });

  it("a failed text is tried again on the next sweeps, up to the limit, then left alone", async () => {
    const { id } = await margaret("America/New_York", { phone: "+12135550177" });
    sendSms.mockRejectedValue(new Error("Twilio is down"));
    const nine = new Date("2026-12-04T14:00:00Z");
    await createTodaysCheckins(nine);
    for (let minute = 0; minute < PROMPT_ATTEMPTS + 2; minute += 1)
      await sendDuePrompts(new Date(nine.getTime() + minute * MINUTE));
    const [row] = await rows(id);
    expect(row).toMatchObject({
      promptSentAt: null,
      promptTokenHash: null,
      promptAttempts: PROMPT_ATTEMPTS,
      promptError: "Twilio is down",
    });
    expect(textsTo("+12135550177")).toHaveLength(PROMPT_ATTEMPTS);
  });

  it("a later check-in time moves today's row before its text goes out", async () => {
    const { id, phone } = await margaret("America/New_York");
    await createTodaysCheckins(new Date("2026-12-04T12:00:00Z"));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T12:00:00Z") });
    expect(
      (await call(settingsRoute.PATCH, "PATCH", { id }, { checkinTime: "10:30" })).status,
    ).toBe(204);
    vi.useRealTimers();
    const [row] = await rows(id);
    expect(row.dueAt.toISOString()).toBe("2026-12-04T15:30:00.000Z");
    await sendDuePrompts(new Date("2026-12-04T14:00:00Z"));
    expect(textsTo(phone)).toHaveLength(0);
    await sendDuePrompts(new Date("2026-12-04T15:30:00Z"));
    expect(textsTo(phone)).toHaveLength(1);
  });

  it("the endpoint needs the cron secret, and answers with what it did", async () => {
    await margaret("America/New_York", { phone: "+12135550166" });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T14:00:00Z") });
    const noSecret = await sweepRoute(req("POST"));
    expect(noSecret.status).toBe(401);
    const wrong = await sweepRoute(req("POST", undefined, { "x-cron-secret": "nope" }));
    expect(wrong.status).toBe(401);
    expect(textsTo("+12135550166")).toHaveLength(0);
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const ran = await sweepRoute(
      req("POST", undefined, { "x-cron-secret": process.env.CRON_SECRET! }),
    );
    expect(ran.status).toBe(200);
    const counts = await ran.json();
    // Step 20: one log line per run, with the same counts and how long it took. Nothing else.
    expect(out.mock.calls.map(([line]) => JSON.parse(line as string))).toEqual([
      {
        time: expect.any(String),
        level: "info",
        event: "checkin_sweep",
        ...counts,
        ms: expect.any(Number),
      },
    ]);
    out.mockRestore();
    expect(counts.created).toBeGreaterThanOrEqual(1);
    expect(counts.prompted).toBeGreaterThanOrEqual(1);
    expect(counts.escalated).toBe(0);
    expect(textsTo("+12135550166")).toHaveLength(1);
  });

  it("the morning greeting follows the senior's clock", () => {
    expect(promptText("Margaret Ellis", 9, "L")).toBe(
      "Good morning Margaret — tap to tell your family you’re okay: L",
    );
    expect(promptText("Margaret Ellis", 14, "L")).toMatch(/^Good afternoon Margaret/);
    expect(promptText("Margaret Ellis", 19, "L")).toMatch(/^Good evening Margaret/);
  });
});

describe("the one-day link in the text", () => {
  it("opens check-in for that day only", async () => {
    const { id } = await margaret("America/New_York", { phone: "+12135550155" });
    await runCheckinSweep(new Date("2026-12-04T14:00:00Z"));
    const token = textsTo("+12135550155")[0][0].body.split("/senior/d/")[1];
    const [row] = await rows(id);
    // Midnight at the end of Dec 4 in New York.
    expect(row.promptLinkExpiresAt?.toISOString()).toBe("2026-12-05T05:00:00.000Z");

    const evening = new Date("2026-12-05T04:00:00Z");
    expect(await dayLinkAlive(token, evening)).toBe(true);
    jar.clear();
    expect(await openDayLink(token, evening)).toBe(true);
    const session = await requireSenior({ door: ["link", "day"] }, evening);
    expect(session).toMatchObject({ door: "day", parentId: id });
    // A text code's door (who-can-see) is not reached through this link.
    await expect(requireSenior({ door: "otp" }, evening)).rejects.toThrow();

    const nextMorning = new Date("2026-12-05T05:00:01Z");
    expect(await dayLinkAlive(token, nextMorning)).toBe(false);
    await expect(requireSenior({}, nextMorning)).rejects.toThrow();
    expect(await openDayLink("made-up-token", evening)).toBe(false);
  });
});

describe("S13 settings", () => {
  it("grace keeps 1, 2 or 4 hours, and nothing else", async () => {
    const { id } = await margaret("America/New_York");
    for (const graceMinutes of [60, 240, 120]) {
      expect((await call(settingsRoute.PATCH, "PATCH", { id }, { graceMinutes })).status).toBe(204);
      const got = await (await call(settingsRoute.GET, "GET", { id })).json();
      expect(got.graceMinutes).toBe(graceMinutes);
    }
    const bad = await call(settingsRoute.PATCH, "PATCH", { id }, { graceMinutes: 90 });
    expect(bad.status).toBe(422);
    const changes = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, id), eq(s.auditLog.action, "checkin.settings_changed")));
    expect(changes).toHaveLength(3);
  });

  it("turning miss alerts off needs the confirm flag; without it nothing changes", async () => {
    const { id } = await margaret("America/New_York");
    const refused = await call(settingsRoute.PATCH, "PATCH", { id }, { missAlertsEnabled: false });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe("confirm_no_alerts");
    let [parent] = await db.select().from(s.parents).where(eq(s.parents.id, id));
    expect(parent.missAlertsEnabled).toBe(true);

    const confirmed = await call(
      settingsRoute.PATCH,
      "PATCH",
      { id },
      { missAlertsEnabled: false, confirmNoAlerts: true },
    );
    expect(confirmed.status).toBe(204);
    [parent] = await db.select().from(s.parents).where(eq(s.parents.id, id));
    expect(parent.missAlertsEnabled).toBe(false);
    expect(await alertRoutes(id)).toEqual([]);
    // Turning them back on never needs a confirm.
    expect(
      (await call(settingsRoute.PATCH, "PATCH", { id }, { missAlertsEnabled: true })).status,
    ).toBe(204);
  });

  it("switching off the last way to reach anyone needs the confirm flag too", async () => {
    const { id, user } = await margaret("America/New_York");
    const [mine] = await db.select().from(s.memberships).where(eq(s.memberships.userId, user.id));
    // No phone and no push yet, so email is Sarah's only way.
    expect((await alertRoutes(id)).map((r) => r.channel)).toEqual(["email"]);
    const off = { target: "member", id: mine.id, channel: "email", enabled: false };
    expect((await call(preferenceRoute, "PUT", { id }, off)).status).toBe(409);
    expect((await alertRoutes(id)).map((r) => r.channel)).toEqual(["email"]);
    expect(
      (await call(preferenceRoute, "PUT", { id }, { ...off, confirmNoAlerts: true })).status,
    ).toBe(204);
    expect(await alertRoutes(id)).toEqual([]);
    // Switching a channel off while another still reaches her needs nothing.
    await call(preferenceRoute, "PUT", { id }, { ...off, enabled: true });
    expect((await call(preferenceRoute, "PUT", { id }, { ...off, channel: "sms" })).status).toBe(
      204,
    );
  });

  it("routes alerts only where they can arrive; a contact's master switch rules their channels", async () => {
    const { id, user } = await margaret("America/New_York");
    expect(await call(mePatch, "PATCH", {}, { phone: "(213) 555-0144" })).toHaveProperty(
      "status",
      204,
    );
    const [me] = await db.select().from(s.users).where(eq(s.users.id, user.id));
    expect(me.phone).toBe("+12135550144");
    const add = async (body: object) =>
      ((await (await call(contactsList.POST, "POST", { id }, body)).json()) as { id: string }).id;
    const ana = await add({
      name: "Ana",
      relationship: "neighbor",
      phone: "2135550111",
      email: "ana@example.com",
      notifyOnMiss: true,
    });
    await add({ name: "Ben", relationship: "friend", phone: "2135550112", notifyOnMiss: true });
    await add({ name: "Cy", relationship: "cousin", phone: "2135550113", notifyOnMiss: false });
    const summary = async () =>
      (await alertRoutes(id)).map((r) => `${r.name}:${r.channel}:${r.to}`);
    expect(await summary()).toEqual([
      "Sarah:sms:+12135550144",
      `Sarah:email:${user.email}`,
      "Ana:sms:+12135550111",
      "Ana:email:ana@example.com",
      "Ben:sms:+12135550112",
    ]);
    await call(
      preferenceRoute,
      "PUT",
      { id },
      { target: "contact", id: ana, channel: "sms", enabled: false },
    );
    await call(
      preferenceRoute,
      "PUT",
      { id },
      { target: "contact", id: ana, channel: "master", enabled: false },
    );
    expect(await summary()).toEqual([
      "Sarah:sms:+12135550144",
      `Sarah:email:${user.email}`,
      "Ben:sms:+12135550112",
    ]);
    // Turned back on, Ana keeps the channels chosen for her: email only.
    await call(
      preferenceRoute,
      "PUT",
      { id },
      { target: "contact", id: ana, channel: "master", enabled: true },
    );
    expect(await summary()).toContain("Ana:email:ana@example.com");
    expect(await summary()).not.toContain("Ana:sms:+12135550111");
    const push = await call(
      preferenceRoute,
      "PUT",
      { id },
      {
        target: "contact",
        id: ana,
        channel: "push",
        enabled: true,
      },
    );
    expect(push.status).toBe(422);
  });

  it("a Viewer can look, but not change settings, alerts or send a test", async () => {
    const { id, user } = await margaret("America/New_York");
    const owner = jar.value;
    const [mine] = await db.select().from(s.memberships).where(eq(s.memberships.userId, user.id));
    const viewer = await signIn("Dan");
    const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
    await db
      .insert(s.memberships)
      .values({ circleId: circle.id, userId: viewer.id, role: "viewer", status: "active" });
    expect((await call(settingsRoute.GET, "GET", { id })).status).toBe(200);
    expect((await call(historyRoute, "GET", { id })).status).toBe(200);
    expect((await call(settingsRoute.PATCH, "PATCH", { id }, { graceMinutes: 60 })).status).toBe(
      403,
    );
    expect(
      (
        await call(
          preferenceRoute,
          "PUT",
          { id },
          {
            target: "member",
            id: mine.id,
            channel: "sms",
            enabled: false,
          },
        )
      ).status,
    ).toBe(403);
    expect((await call(testAlertRoute, "POST", { id })).status).toBe(403);
    expect(sendSms).not.toHaveBeenCalled();
    jar.value = owner;
  });

  it("the test alert goes to the Admin pressing it only, marked as a test, 3 an hour", async () => {
    const { id, user } = await margaret("America/New_York");
    await call(mePatch, "PATCH", {}, { phone: "2135550133" });
    const sent = await call(testAlertRoute, "POST", { id });
    // Step 13: the full cascade; with no device turned on for push, that is text and email.
    expect(await sent.json()).toEqual({ push: 0, sms: true, email: true });
    expect(sendSms).toHaveBeenCalledWith({
      to: "+12135550133",
      body: expect.stringMatching(
        /^\[TEST\] No check-in from Margaret today\. Due 9:00 AM, grace ended 11:00 AM\. This is only a test\. Nothing is wrong\.$/,
      ),
    });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: user.email,
        subject: "[TEST] No check-in from Margaret today",
        html: expect.stringContaining(">Test only</span>"),
      }),
    );
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    await call(testAlertRoute, "POST", { id });
    await call(testAlertRoute, "POST", { id });
    expect((await call(testAlertRoute, "POST", { id })).status).toBe(429);
  });
});

describe("GET /parents/:id/checkins", () => {
  it("returns the days in the range, and refuses a bad or too-long one", async () => {
    const { id } = await margaret("America/New_York");
    for (const day of ["2026-11-30", "2026-12-01", "2026-12-02"]) {
      await db.insert(s.checkins).values({
        parentId: id,
        localDate: day,
        dueAt: new Date(`${day}T14:00:00Z`),
        graceEndsAt: new Date(`${day}T16:00:00Z`),
      });
    }
    const got = await (await historyRoute(req("GET"), ctx({ id }))).json();
    expect(Array.isArray(got)).toBe(true);
    const ranged = await historyRoute(
      new Request("http://localhost/x?from=2026-12-01&to=2026-12-02"),
      ctx({ id }),
    );
    expect((await ranged.json()).map((d: { localDate: string }) => d.localDate)).toEqual([
      "2026-12-01",
      "2026-12-02",
    ]);
    for (const query of [
      "from=nope",
      "from=2026-12-02&to=2026-12-01",
      "from=2024-01-01&to=2026-01-01",
    ])
      expect(
        (await historyRoute(new Request(`http://localhost/x?${query}`), ctx({ id }))).status,
      ).toBe(400);
  });
});

describe("the dashboard uses the same fallback zone", () => {
  it("a parent set up but not yet visited by the senior shows today's time", async () => {
    const { id } = await margaret(null, { setupTimezone: "America/Chicago" });
    const { getParent } = await import("@/server/parents");
    expect((await getParent(id))!.today).toMatchObject({ state: "pending" });
  });
});
