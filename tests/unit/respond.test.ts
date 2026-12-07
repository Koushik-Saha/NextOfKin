import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import twilio from "twilio";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { POST as respondRoute } from "@/app/api/v1/checkins/respond/route";
import { POST as webhookRoute } from "@/app/api/v1/webhooks/twilio/sms/route";
import * as s from "@/db/schema";
import {
  createSeniorSession,
  createSession,
  setSeniorCookie,
  setSessionCookie,
} from "@/lib/auth/session";
import { hashPhone } from "@/lib/auth/senior-keys";
import { getDb } from "@/lib/db";
import { seniorToday } from "@/server/checkin-respond";
import { createTodaysCheckins, sendDuePrompts } from "@/server/checkins";
import { openSeniorLink } from "@/server/senior";
import { isOk, REPLIES } from "@/server/sms-reply";
import { jar } from "../support/cookie-jar";

const { sendAllClear, sendSms } = vi.hoisted(() => ({ sendAllClear: vi.fn(), sendSms: vi.fn() }));
vi.mock("@/server/all-clear", () => ({ sendAllClear }));
vi.mock("@/lib/twilio", async (original) => ({
  ...(await original<typeof import("@/lib/twilio")>()),
  sendSms,
}));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const TOKEN = "test-only-twilio-auth-token";
const WEBHOOK = "http://localhost:3000/api/v1/webhooks/twilio/sms";
let nextPhone = 1000;

beforeAll(() => {
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
});
beforeEach(() => {
  jar.clear();
  sendAllClear.mockReset();
  sendSms.mockReset();
});

/** Margaret checks in at 9:00 New York time; returns her parent id, phone and personal link. */
async function margaret(extra: Partial<typeof s.parents.$inferInsert> = {}) {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName: "Sarah" })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  const response = await createRoute(
    new Request("http://localhost/x", {
      method: "POST",
      body: JSON.stringify({
        fullName: "Margaret Ellis",
        dateOfBirth: "1948-03-04",
        primaryLanguage: "English",
      }),
    }),
  );
  const { id, seniorLink } = (await response.json()) as { id: string; seniorLink: string };
  const phone = `+1213557${nextPhone++}`;
  await db
    .update(s.parents)
    .set({
      checkinTime: "09:00",
      graceMinutes: 120,
      seniorTimezone: "America/New_York",
      phone,
      ...extra,
    })
    .where(eq(s.parents.id, id));
  jar.clear();
  return { id, phone, link: new URL(seniorLink).pathname.split("/").at(-1)! };
}

const today = (id: string) => db.select().from(s.checkins).where(eq(s.checkins.parentId, id));
const tap = (localDate?: string) =>
  respondRoute(
    new Request("http://localhost/x", {
      method: "POST",
      body: JSON.stringify(localDate ? { localDate } : {}),
    }),
  );
/** A text arriving at the webhook, signed the way Twilio signs it, or not. */
function text(
  from: string,
  body: string,
  signature: "valid" | "none" | "forged" = "valid",
  sid = `SM${randomUUID()}`,
) {
  const params = { From: from, Body: body, To: "+12135550000", MessageSid: sid };
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (signature === "valid")
    headers["x-twilio-signature"] = twilio.getExpectedTwilioSignature(TOKEN, WEBHOOK, params);
  if (signature === "forged")
    headers["x-twilio-signature"] = twilio.getExpectedTwilioSignature("wrong", WEBHOOK, params);
  return webhookRoute(
    new Request(WEBHOOK, { method: "POST", headers, body: new URLSearchParams(params) }),
  );
}
const replyOf = async (response: Response) =>
  /<Message>(.*)<\/Message>/.exec(await response.text())?.[1].replaceAll("&#8217;", "’") ?? null;

describe("tapping I'M OK", () => {
  it("marks today okay, and a second tap changes nothing but answers the same", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T14:05:00Z") });
    try {
      const { id, link } = await margaret();
      expect(await openSeniorLink(link)).toBe(true);
      const first = await tap();
      expect(first.status).toBe(200);
      const answer = await first.json();
      expect(answer).toMatchObject({
        state: "confirmed",
        atLabel: "9:05 AM",
        localDate: "2026-12-04",
      });

      vi.setSystemTime(new Date("2026-12-04T14:30:00Z"));
      const again = await (await tap()).json();
      expect(again).toEqual(answer);
      const [row] = await today(id);
      expect(row).toMatchObject({ status: "ok", method: "link" });
      expect(row.checkedInAt?.toISOString()).toBe("2026-12-04T14:05:00.000Z");
      // Nobody was told about a miss, so there is no all-clear to send.
      expect(sendAllClear).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("before the check-in time counts for the day, and no text is sent after", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T12:00:00Z") });
    try {
      const { id, link, phone } = await margaret();
      await openSeniorLink(link);
      expect((await tap()).status).toBe(200);
      const [row] = await today(id);
      expect(row).toMatchObject({ localDate: "2026-12-04", status: "ok" });
      await createTodaysCheckins(new Date("2026-12-04T14:00:00Z"));
      await sendDuePrompts(new Date("2026-12-04T14:00:00Z"));
      expect(sendSms.mock.calls.filter(([sms]) => sms.to === phone)).toEqual([]);
      expect(await today(id)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("after the family was told, flips the day to okay and sends the all-clear exactly once", async () => {
    const { id, link, phone } = await margaret();
    await createTodaysCheckins(new Date("2026-12-04T13:00:00Z"));
    await db.update(s.checkins).set({ status: "missed" }).where(eq(s.checkins.parentId, id));
    const [missed] = await today(id);

    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T18:00:00Z") });
    try {
      await openSeniorLink(link);
      expect((await tap()).status).toBe(200);
      expect((await tap()).status).toBe(200);
      expect(await replyOf(await text(phone, "OK"))).toBe(REPLIES.thanks);
    } finally {
      vi.useRealTimers();
    }
    expect(sendAllClear).toHaveBeenCalledTimes(1);
    expect(sendAllClear).toHaveBeenCalledWith(missed.id);
    expect((await today(id))[0]).toMatchObject({ status: "ok", method: "link" });
  });

  it("a tap kept from another day is refused, so it never answers for today", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-05T14:00:00Z") });
    try {
      const { id, link } = await margaret();
      await openSeniorLink(link);
      const stale = await tap("2026-12-04");
      expect(stale.status).toBe(409);
      expect((await stale.json()).error).toBe("other_day");
      expect(await today(id)).toEqual([]);
      expect((await tap("2026-12-05")).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("needs a link session: a text code (D9), a child, or nobody gets nothing", async () => {
    const { id, phone } = await margaret();
    const [senior] = await db
      .select()
      .from(s.memberships)
      .innerJoin(s.circles, eq(s.circles.id, s.memberships.circleId))
      .where(and(eq(s.circles.parentId, id), eq(s.memberships.role, "senior")));
    await setSeniorCookie(
      await createSeniorSession(db, {
        membershipId: senior.memberships.id,
        door: "otp",
        doorHash: hashPhone(phone),
      }),
    );
    expect((await tap()).status).toBe(403);
    jar.clear();
    expect((await tap()).status).toBe(401);
    expect(await today(id)).toEqual([]);
  });

  it("with no check-in time set, says so and records nothing", async () => {
    const { id, link } = await margaret({ checkinTime: null });
    await openSeniorLink(link);
    const response = await tap();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("not_set_up");
    expect(await today(id)).toEqual([]);
  });
});

describe("replying OK to the text", () => {
  it("checks in, with a thank-you", async () => {
    const { id, phone } = await margaret();
    const response = await text(phone, "Ok");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/text\/xml/);
    expect(await replyOf(response)).toBe(REPLIES.thanks);
    expect((await today(id))[0]).toMatchObject({ status: "ok", method: "sms" });
    expect(sendAllClear).not.toHaveBeenCalled();
  });

  it("Step 24: a replayed OK (same Twilio message) never answers a later day, and says nothing", async () => {
    const { id, phone } = await margaret();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T18:00:00Z") });
    try {
      const sid = `SM${randomUUID()}`;
      expect(await replyOf(await text(phone, "OK", "valid", sid))).toBe(REPLIES.thanks);
      // The next day, before she answers, someone posts the same signed request again.
      vi.setSystemTime(new Date("2026-12-05T18:00:00Z"));
      await createTodaysCheckins(new Date("2026-12-05T18:00:00Z"));
      const replayed = await text(phone, "OK", "valid", sid);
      expect(replayed.status).toBe(200);
      expect(await replayed.text()).toBe(`<?xml version="1.0" encoding="UTF-8"?><Response/>`);
      const days = await today(id);
      expect(days.find((day) => day.localDate === "2026-12-04")).toMatchObject({ status: "ok" });
      expect(days.find((day) => day.localDate === "2026-12-05")?.status).not.toBe("ok");
      // Her own new OK still works.
      expect(await replyOf(await text(phone, "OK"))).toBe(REPLIES.thanks);
      expect((await today(id)).find((day) => day.localDate === "2026-12-05")).toMatchObject({
        status: "ok",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("Step 24: a signed call with no message id is not a text: no reply, nothing changes", async () => {
    const { id, phone } = await margaret();
    const params = { From: phone, Body: "OK", To: "+12135550000" };
    const response = await webhookRoute(
      new Request(WEBHOOK, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-twilio-signature": twilio.getExpectedTwilioSignature(TOKEN, WEBHOOK, params),
        },
        body: new URLSearchParams(params),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(`<?xml version="1.0" encoding="UTF-8"?><Response/>`);
    expect(await today(id)).toEqual([]);
  });

  it("the first answer wins across channels, either way round", async () => {
    const a = await margaret();
    await openSeniorLink(a.link);
    await tap();
    const [tapped] = await today(a.id);
    expect(await replyOf(await text(a.phone, "OKAY"))).toBe(REPLIES.thanks);
    expect((await today(a.id))[0]).toMatchObject({
      method: "link",
      checkedInAt: tapped.checkedInAt,
    });

    jar.clear();
    const b = await margaret();
    await text(b.phone, "ok");
    const [texted] = await today(b.id);
    await openSeniorLink(b.link);
    expect((await tap()).status).toBe(200);
    expect((await today(b.id))[0]).toMatchObject({
      method: "sms",
      checkedInAt: texted.checkedInAt,
    });
  });

  it("anything else changes nothing and gets one gentle line", async () => {
    const { id, phone } = await margaret();
    for (const body of ["Hello", "not ok", "k", ""]) {
      expect(await replyOf(await text(phone, body)), body).toBe(REPLIES.howTo);
    }
    expect(await today(id)).toEqual([]);
  });

  it("an unknown number changes nothing, gets one neutral line, and is noted without the number", async () => {
    const before = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.action, "sms.unknown_sender"), isNull(s.auditLog.parentId)));
    expect(await replyOf(await text("+12135559999", "OK"))).toBe(REPLIES.unknown);
    const after = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.action, "sms.unknown_sender"), isNull(s.auditLog.parentId)));
    expect(after.length - before.length).toBe(1);
    expect(JSON.stringify(after)).not.toContain("2135559999");
  });

  it("a phone two people share can't say who is okay, so neither is checked in", async () => {
    const a = await margaret();
    const b = await margaret();
    await db.update(s.parents).set({ phone: a.phone }).where(eq(s.parents.id, b.id));
    expect(await replyOf(await text(a.phone, "OK"))).toBe(REPLIES.shared);
    expect(await today(a.id)).toEqual([]);
    expect(await today(b.id)).toEqual([]);
  });

  it("an unsigned or forged call is refused with 403 and changes nothing", async () => {
    const { id, phone } = await margaret();
    for (const signature of ["none", "forged"] as const) {
      const response = await text(phone, "OK", signature);
      expect(response.status).toBe(403);
    }
    expect(await today(id)).toEqual([]);
    const saved = process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_AUTH_TOKEN;
    try {
      expect((await text(phone, "OK")).status).toBe(403);
    } finally {
      process.env.TWILIO_AUTH_TOKEN = saved;
    }
    expect(await today(id)).toEqual([]);
  });

  it("reads OK the way people type it", () => {
    for (const yes of ["OK", "ok", "Ok!", "okay", "OKAY thanks", "  ok  ", "ok."])
      expect(isOk(yes), yes).toBe(true);
    for (const no of ["", "k", "not ok", "okayyy", "o k", "👍"]) expect(isOk(no), no).toBe(false);
  });
});

describe("what S16 shows, on the senior's clock", () => {
  it("waiting, then the gentle reminder in grace, then late, then Confirmed for the rest of the day", async () => {
    const { id } = await margaret();
    const at = (iso: string) => seniorToday(id, new Date(iso));
    expect(await at("2026-12-04T13:00:00Z")).toMatchObject({
      state: "waiting",
      greeting: "Good morning, Margaret",
    });
    expect((await at("2026-12-04T14:30:00Z"))?.state).toBe("grace");
    expect((await at("2026-12-04T16:30:00Z"))?.state).toBe("late");
    expect((await at("2026-12-04T19:00:00Z"))?.greeting).toBe("Good afternoon, Margaret");

    await createTodaysCheckins(new Date("2026-12-04T13:00:00Z"));
    await db
      .update(s.checkins)
      .set({ status: "ok", checkedInAt: new Date("2026-12-04T14:10:00Z") })
      .where(eq(s.checkins.parentId, id));
    expect(await at("2026-12-04T23:00:00Z")).toEqual({
      state: "confirmed",
      greeting: "Good evening, Margaret",
      localDate: "2026-12-04",
      atLabel: "9:10 AM",
    });
    // The next morning starts fresh.
    expect((await at("2026-12-05T13:00:00Z"))?.state).toBe("waiting");
  });

  it("without a time zone or a check-in time, just says hello", async () => {
    const { id } = await margaret({ seniorTimezone: null, checkinTime: null });
    expect(await seniorToday(id)).toEqual({ state: "not_set_up", greeting: "Hello, Margaret" });
  });
});

describe("Step 20: counted and logged, never with content", () => {
  const umamiEvents = (calls: unknown[][]) =>
    calls.map(([, init]) => JSON.parse((init as RequestInit).body as string).payload);

  beforeEach(() => {
    vi.stubEnv("UMAMI_SCRIPT_URL", "https://stats.example/script.js");
    vi.stubEnv("UMAMI_WEBSITE_ID", "site-1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("a check-in is counted once a day, by method: the button is 'link', a text 'sms'", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T14:05:00Z") });
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
    const button = await margaret();
    const texted = await margaret();
    expect(await openSeniorLink(button.link)).toBe(true);
    await tap();
    await tap();
    jar.clear();
    await text(texted.phone, "OK");
    await text(texted.phone, "ok again");
    expect(umamiEvents(sent.mock.calls)).toEqual([
      expect.objectContaining({ name: "checkin_responded", data: { method: "link" } }),
      expect.objectContaining({ name: "checkin_responded", data: { method: "sms" } }),
    ]);
  });

  it("each text is one log line: last four digits, what happened, the parent id; never the text", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T14:05:00Z") });
    const { id, phone } = await margaret();
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await text(phone, "OK, took my Warfarin");
    await text(phone, "Feeling dizzy after the Warfarin");
    await text("+12135559999", "Who is this?");
    await text(phone, "OK", "forged");
    const lines = [...out.mock.calls, ...err.mock.calls].map(
      ([line]) => JSON.parse(line as string) as Record<string, unknown>,
    );
    const shape = { time: expect.any(String), ms: expect.any(Number) };
    expect(lines).toEqual([
      {
        ...shape,
        level: "info",
        event: "twilio_sms",
        from_last4: phone.slice(-4),
        outcome: "thanks",
        parentId: id,
      },
      {
        ...shape,
        level: "info",
        event: "twilio_sms",
        from_last4: phone.slice(-4),
        outcome: "howTo",
        parentId: id,
      },
      {
        ...shape,
        level: "info",
        event: "twilio_sms",
        from_last4: "9999",
        outcome: "unknown",
        parentId: null,
      },
      { time: expect.any(String), level: "warn", event: "twilio_sms_rejected", status: 403 },
    ]);
    const logged = JSON.stringify(lines);
    expect(logged).not.toMatch(/Warfarin|dizzy|Who is this/);
    expect(logged).not.toContain(phone);
    expect(logged).not.toContain(phone.slice(-7));
  });
});
