import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { POST as ackRoute } from "@/app/api/v1/parents/[id]/alerts/[checkinId]/acknowledge/route";
import { POST as resolveRoute } from "@/app/api/v1/parents/[id]/alerts/[checkinId]/resolve/route";
import { POST as testAlertRoute } from "@/app/api/v1/parents/[id]/checkin-settings/test-alert/route";
import * as pushRoute from "@/app/api/v1/push/subscriptions/route";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getAlertView } from "@/server/alert-view";
import { respondToCheckin } from "@/server/checkin-respond";
import { createTodaysCheckins } from "@/server/checkins";
import { acknowledgeAlert } from "@/server/escalation";
import { runCheckinSweep } from "@/server/jobs/checkin-sweep";
import { getParent } from "@/server/parents";
import { jar } from "../support/cookie-jar";
import { recordUmami } from "../support/umami";

type Sent = { channel: "push" | "sms" | "email"; to: string; text: string };
const { sent, sendSms, sendEmail, sendPush } = vi.hoisted(() => {
  const sent: Sent[] = [];
  return {
    sent,
    sendSms: vi.fn(async (sms: { to: string; body: string }) => {
      sent.push({ channel: "sms", to: sms.to, text: sms.body });
    }),
    sendEmail: vi.fn(async (email: { to: string; subject: string; text: string }) => {
      sent.push({ channel: "email", to: email.to, text: `${email.subject} | ${email.text}` });
    }),
    sendPush: vi.fn(
      async (device: { endpoint: string }, message: { title: string; body: string }) => {
        sent.push({
          channel: "push",
          to: device.endpoint,
          text: `${message.title} | ${message.body}`,
        });
        return "sent" as "sent" | "gone";
      },
    ),
  };
});
vi.mock("@/lib/twilio", () => ({ sendSms }));
vi.mock("@/lib/email", () => ({ sendEmail }));
vi.mock("@/lib/push", () => ({ sendPush, vapidPublicKey: () => "test-key" }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const NINE = new Date("2026-12-04T14:00:00Z"); // 9:00 in New York
const ELEVEN = new Date("2026-12-04T16:00:00Z"); // when the 2-hour grace ends
const MINUTE = 60_000;
let n = 1000;

beforeEach(() => {
  jar.clear();
  sent.length = 0;
  sendSms.mockClear();
  sendEmail.mockClear();
  sendPush.mockClear();
});

async function account(displayName: string, phone: string | null = null) {
  const [user] = await db
    .insert(s.users)
    .values({
      email: `${displayName.toLowerCase()}-${randomUUID()}@example.com`,
      displayName,
      phone,
    })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  const cookie = jar.value;
  return { user, as: () => void (jar.value = cookie) };
}

/**
 * Margaret's circle: Sarah (Admin: push, text and email), Tom (Viewer), Ana (contact, told, with
 * an email address) and Ben (contact, not told).
 */
async function family() {
  const sarah = await account("Sarah", `+1213558${n++}`);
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
  const { id } = (await response.json()) as { id: string };
  const margaretPhone = `+1213559${n++}`;
  await db
    .update(s.parents)
    .set({
      checkinTime: "09:00",
      graceMinutes: 120,
      seniorTimezone: "America/New_York",
      phone: margaretPhone,
    })
    .where(eq(s.parents.id, id));
  const endpoint = `https://push.example.com/${randomUUID()}`;
  await db
    .insert(s.pushSubscriptions)
    .values({ userId: sarah.user.id, endpoint, p256dh: "p", auth: "a" });
  const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  const tom = await account("Tom", `+1213558${n++}`);
  await db
    .insert(s.memberships)
    .values({ circleId: circle.id, userId: tom.user.id, role: "viewer", status: "active" });
  const [ana, ben] = await db
    .insert(s.emergencyContacts)
    .values([
      {
        parentId: id,
        name: "Ana",
        relationship: "neighbor",
        phone: `+1213558${n++}`,
        email: `ana-${randomUUID()}@example.com`,
        callOrder: 1,
        notifyOnMiss: true,
      },
      {
        parentId: id,
        name: "Ben",
        relationship: "friend",
        phone: `+1213558${n++}`,
        callOrder: 2,
        notifyOnMiss: false,
      },
    ])
    .returning();
  sarah.as();
  await createTodaysCheckins(new Date(NINE.getTime() - 60 * MINUTE));
  const [day] = await db.select().from(s.checkins).where(eq(s.checkins.parentId, id));
  return { id, sarah, tom, ana, ben, endpoint, margaretPhone, checkinId: day.id };
}
type Family = Awaited<ReturnType<typeof family>>;
const theirs = (f: Family) => {
  const mine = new Set([
    f.sarah.user.phone,
    f.sarah.user.email,
    f.endpoint,
    f.ana.phone,
    f.ana.email,
    f.tom.user.phone,
    f.tom.user.email,
    f.ben.phone,
  ]);
  return sent.filter((m) => mine.has(m.to));
};
const day = async (checkinId: string) =>
  (await db.select().from(s.checkins).where(eq(s.checkins.id, checkinId)))[0];
const rows = (checkinId: string) =>
  db.select().from(s.alerts).where(eq(s.alerts.checkinId, checkinId));
const call = (handler: unknown, params: object, body?: unknown) =>
  (handler as (r: Request, c: unknown) => Promise<Response>)(
    new Request("http://localhost/x", {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );

describe("when the family is told", () => {
  it("at the end of grace in the senior's time zone, and not a minute before", async () => {
    const f = await family();
    await runCheckinSweep(new Date(ELEVEN.getTime() - MINUTE));
    expect(await day(f.checkinId)).toMatchObject({ status: "pending", escalatedAt: null });
    expect(theirs(f)).toEqual([]);
    await runCheckinSweep(ELEVEN);
    expect(await day(f.checkinId)).toMatchObject({ status: "missed", escalatedAt: ELEVEN });
    expect(theirs(f).length).toBeGreaterThan(0);
  });

  it("Admins and flagged contacts only, push then text then email, once however often the sweep runs", async () => {
    const f = await family();
    for (let run = 0; run < 3; run += 1) await runCheckinSweep(ELEVEN);
    const got = theirs(f);
    // Channel by channel: every push, then every text, then every email.
    expect(got.map((m) => m.channel)).toEqual(["push", "sms", "sms", "email", "email"]);
    expect(got.map((m) => `${m.channel}:${m.to}`).sort()).toEqual(
      [
        `push:${f.endpoint}`,
        `sms:${f.sarah.user.phone}`,
        `sms:${f.ana.phone}`,
        `email:${f.sarah.user.email}`,
        `email:${f.ana.email}`,
      ].sort(),
    );
    // Never the Viewer, never the contact who isn't flagged.
    expect(got.some((m) => [f.tom.user.phone, f.tom.user.email, f.ben.phone].includes(m.to))).toBe(
      false,
    );
    const logged = await rows(f.checkinId);
    expect(logged).toHaveLength(5);
    expect(logged.every((r) => r.status === "sent" && r.kind === "miss" && r.sentAt)).toBe(true);
    expect(logged.map((r) => r.recipientName).sort()).toEqual([
      "Ana",
      "Ana",
      "Sarah",
      "Sarah",
      "Sarah",
    ]);
  });

  it("states the facts, with the alert link for family and Margaret's number for contacts", async () => {
    const f = await family();
    await runCheckinSweep(ELEVEN);
    const facts = "No check-in from Margaret today. Due 9:00 AM, grace ended 11:00 AM.";
    const toSarah = theirs(f).find((m) => m.to === f.sarah.user.phone)!;
    expect(toSarah.text).toBe(
      `${facts} http://localhost:3000/dashboard/parents/${f.id}/alerts/${f.checkinId}`,
    );
    const toAna = theirs(f).find((m) => m.to === f.ana.phone)!;
    expect(toAna.text).toBe(`${facts} Margaret’s phone: ${f.margaretPhone}.`);
    expect(theirs(f).find((m) => m.channel === "push")!.text).toBe(
      `No check-in from Margaret today | ${facts}`,
    );
    // The emails: the status named in words; the button to the alert for family only.
    const html = (to: string | null) =>
      (sendEmail.mock.calls as unknown as [{ to: string; html: string }][]).find(
        ([email]) => email.to === to,
      )![0].html;
    for (const to of [f.sarah.user.email, f.ana.email]) {
      expect(html(to)).toContain(">Missed check-in</span>");
      expect(html(to)).toContain(facts);
    }
    expect(html(f.sarah.user.email)).toContain(">Open the alert</a>");
    expect(html(f.ana.email)).not.toContain("<a ");
  });

  it("with miss alerts off, the day is still marked missed but nobody is sent anything", async () => {
    const f = await family();
    await db.update(s.parents).set({ missAlertsEnabled: false }).where(eq(s.parents.id, f.id));
    await runCheckinSweep(ELEVEN);
    expect((await day(f.checkinId)).status).toBe("missed");
    expect(theirs(f)).toEqual([]);
  });

  it("a channel that fails is logged as failed, and the others still go", async () => {
    const f = await family();
    sendSms.mockImplementationOnce(async () => {
      throw new Error("Twilio is down");
    });
    await runCheckinSweep(ELEVEN);
    const logged = await rows(f.checkinId);
    expect(logged.filter((r) => r.status === "failed")).toEqual([
      expect.objectContaining({ channel: "sms", error: "Twilio is down" }),
    ]);
    expect(logged.filter((r) => r.status === "sent")).toHaveLength(4);
  });
});

describe("acknowledging", () => {
  it("the first ack stops every miss alert not yet sent", async () => {
    const f = await family();
    // Sarah taps "I'm handling this" on her phone the moment the push arrives.
    sendPush.mockImplementationOnce(
      async (device: { endpoint: string }, message: { title: string; body: string }) => {
        sent.push({
          channel: "push",
          to: device.endpoint,
          text: `${message.title} | ${message.body}`,
        });
        await acknowledgeAlert(
          f.id,
          { id: f.sarah.user.id, email: f.sarah.user.email, displayName: "Sarah" },
          f.checkinId,
        );
        return "sent";
      },
    );
    await runCheckinSweep(ELEVEN);
    expect(theirs(f).map((m) => m.channel)).toEqual(["push"]);
    const logged = await rows(f.checkinId);
    expect(logged.filter((r) => r.status === "cancelled")).toHaveLength(4);
    expect(await day(f.checkinId)).toMatchObject({ acknowledgedByUserId: f.sarah.user.id });
    await runCheckinSweep(new Date(ELEVEN.getTime() + 5 * MINUTE));
    expect(theirs(f)).toHaveLength(1);
  });

  it("only an Admin of this parent can acknowledge or resolve", async () => {
    const f = await family();
    await runCheckinSweep(ELEVEN);
    f.tom.as();
    expect((await call(ackRoute, { id: f.id, checkinId: f.checkinId })).status).toBe(403);
    expect(
      (
        await call(
          resolveRoute,
          { id: f.id, checkinId: f.checkinId },
          { resolution: "false_alarm" },
        )
      ).status,
    ).toBe(403);
    await account("Eve");
    expect((await call(ackRoute, { id: f.id, checkinId: f.checkinId })).status).toBe(403);
    f.sarah.as();
    expect((await call(ackRoute, { id: f.id, checkinId: randomUUID() })).status).toBe(404);
    expect((await call(ackRoute, { id: f.id, checkinId: f.checkinId })).status).toBe(204);
  });
});

describe("resolving", () => {
  it("counts a resolution as alert_resolved once, with nothing about it", async () => {
    const f = await family();
    await runCheckinSweep(ELEVEN);
    const umami = recordUmami();
    try {
      const params = { id: f.id, checkinId: f.checkinId };
      const body = { resolution: "reached_by_phone", note: "She was in the garden." };
      expect((await call(resolveRoute, params, body)).status).toBe(204);
      expect((await call(resolveRoute, params, body)).status).toBe(409);
      expect(umami.names()).toEqual(["alert_resolved"]);
      expect(JSON.stringify(umami.payloads)).not.toMatch(/garden|reached/);
    } finally {
      umami.stop();
    }
  });

  it("needs what happened; the note is kept and logged; everyone alerted hears it the same way", async () => {
    const f = await family();
    await runCheckinSweep(ELEVEN);
    const missSends = theirs(f).map((m) => `${m.channel}:${m.to}`);
    sent.length = 0;

    const params = { id: f.id, checkinId: f.checkinId };
    const bare = await call(resolveRoute, params, { note: "All fine" });
    expect(bare.status).toBe(422);
    expect((await bare.json()).fields.resolution).toBe("Please choose what happened.");
    expect((await day(f.checkinId)).resolvedAt).toBeNull();

    const done = await call(resolveRoute, params, {
      resolution: "reached_by_phone",
      note: "She was in the garden.",
    });
    expect(done.status).toBe(204);
    expect(await day(f.checkinId)).toMatchObject({
      resolution: "reached_by_phone",
      resolutionNote: "She was in the garden.",
      resolvedByUserId: f.sarah.user.id,
    });
    const [logged] = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, f.id), eq(s.auditLog.action, "alert.resolved")));
    expect(logged.details).toEqual({
      checkinId: f.checkinId,
      resolution: "reached_by_phone",
      note: "She was in the garden.",
    });

    expect(
      theirs(f)
        .map((m) => `${m.channel}:${m.to}`)
        .sort(),
    ).toEqual([...missSends].sort());
    expect(theirs(f).find((m) => m.to === f.ana.phone)!.text).toBe(
      "Update: Margaret is okay. Sarah marked the missed check-in resolved: Reached Margaret by phone. Note: She was in the garden.",
    );
    expect((await call(resolveRoute, params, { resolution: "false_alarm" })).status).toBe(409);
    expect((await getParent(f.id))!.openAlert).toBeNull();
  });
});

describe("a late check-in", () => {
  it("closes the alert itself and sends exactly one all-clear per person and channel told", async () => {
    const f = await family();
    await runCheckinSweep(ELEVEN);
    expect((await getParent(f.id))!.openAlert).toMatchObject({
      checkinId: f.checkinId,
      due: "9:00 AM",
    });
    const missSends = theirs(f).map((m) => `${m.channel}:${m.to}`);
    sent.length = 0;

    const late = new Date(ELEVEN.getTime() + 42 * MINUTE);
    await respondToCheckin(f.id, "link", late);
    await respondToCheckin(f.id, "sms", new Date(late.getTime() + MINUTE));
    await runCheckinSweep(new Date(late.getTime() + 2 * MINUTE));

    expect(
      theirs(f)
        .map((m) => `${m.channel}:${m.to}`)
        .sort(),
    ).toEqual([...missSends].sort());
    expect(theirs(f).find((m) => m.to === f.ana.phone)!.text).toBe(
      "All clear: Margaret checked in late, at 11:42 AM. Nothing more to do.",
    );
    expect(await day(f.checkinId)).toMatchObject({ status: "ok", resolution: "checked_in_late" });
    expect((await rows(f.checkinId)).filter((r) => r.kind === "all_clear")).toHaveLength(
      missSends.length,
    );
    expect((await getParent(f.id))!.openAlert).toBeNull();
    const view = await getAlertView(f.id, f.checkinId, f.sarah.user.id);
    expect(view?.checkedInLateAt).toBe("11:42 AM");
  });
});

describe("the S15 view", () => {
  it("says who was told, and who is handling it", async () => {
    const f = await family();
    await runCheckinSweep(ELEVEN);
    await acknowledgeAlert(
      f.id,
      { id: f.sarah.user.id, email: f.sarah.user.email, displayName: "Sarah" },
      f.checkinId,
      new Date(ELEVEN.getTime() + 6 * MINUTE),
    );
    const asTom = await getAlertView(f.id, f.checkinId, f.tom.user.id);
    expect(asTom).toMatchObject({
      first: "Margaret",
      due: "9:00 AM",
      graceEnded: "11:00 AM",
      acknowledged: { name: "Sarah", at: "11:06 AM", isYou: false },
      firstContact: { name: "Ana", relationship: "neighbor" },
    });
    expect(asTom!.told).toEqual([
      { name: "Sarah", channels: ["phone alert", "text", "email"], at: "11:00 AM" },
      { name: "Ana", channels: ["text", "email"], at: "11:00 AM" },
    ]);
    expect((await getAlertView(f.id, f.checkinId, f.sarah.user.id))!.acknowledged?.isYou).toBe(
      true,
    );
  });
});

describe("the test alert (S13)", () => {
  it("runs the whole cascade to the Admin pressing it, and nobody else, marked as a test", async () => {
    const f = await family();
    const response = await call(testAlertRoute, { id: f.id });
    expect(await response.json()).toEqual({ push: 1, sms: true, email: true });
    expect(sent.map((m) => `${m.channel}:${m.to}`)).toEqual([
      `push:${f.endpoint}`,
      `sms:${f.sarah.user.phone}`,
      `email:${f.sarah.user.email}`,
    ]);
    expect(sent.every((m) => m.text.includes("[TEST]"))).toBe(true);
    expect(await rows(f.checkinId)).toEqual([]);
  });
});

describe("push devices", () => {
  it("are saved per account and device, and a gone device is forgotten", async () => {
    const f = await family();
    const endpoint = `https://push.example.com/${randomUUID()}`;
    const saved = await pushRoute.POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: "key", auth: "secret" },
          expirationTime: null,
        }),
      }),
    );
    expect(saved.status).toBe(204);
    const mine = await db
      .select()
      .from(s.pushSubscriptions)
      .where(eq(s.pushSubscriptions.userId, f.sarah.user.id));
    expect(mine.map((d) => d.endpoint).sort()).toEqual([f.endpoint, endpoint].sort());
    const http = await pushRoute.POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({
          endpoint: "http://insecure.example.com/x",
          keys: { p256dh: "k", auth: "a" },
        }),
      }),
    );
    expect(http.status).toBe(422);

    const usual = sendPush.getMockImplementation()!;
    sendPush.mockImplementation(async () => "gone" as const);
    try {
      await runCheckinSweep(ELEVEN);
    } finally {
      sendPush.mockImplementation(usual);
    }
    expect(
      await db
        .select()
        .from(s.pushSubscriptions)
        .where(eq(s.pushSubscriptions.userId, f.sarah.user.id)),
    ).toEqual([]);
  });
});
