import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { runCheckinSweep } from "@/server/jobs/checkin-sweep";
import { jar } from "../support/cookie-jar";
import { db, family, freshPhone } from "./world";

// Step 21, flow 1: when the morning text and the miss alerts go out. Margaret lives in New York,
// Sarah set her up from Los Angeles. A fake clock (each sweep is given its time) and stubbed
// Twilio, Resend and push: nothing is sent and nothing waits.

type Sent = { at: string; channel: "sms" | "email" | "push"; to: string; text: string };
const { sent, clock } = vi.hoisted(() => ({ sent: [] as Sent[], clock: { now: "" } }));
vi.mock("@/lib/twilio", () => ({
  sendSms: async (sms: { to: string; body: string }) =>
    void sent.push({ at: clock.now, channel: "sms", to: sms.to, text: sms.body }),
}));
vi.mock("@/lib/email", () => ({
  sendEmail: async (email: { to: string; subject: string }) =>
    void sent.push({ at: clock.now, channel: "email", to: email.to, text: email.subject }),
}));
vi.mock("@/lib/push", () => ({
  vapidPublicKey: () => "test-key",
  sendPush: async (device: { endpoint: string }, message: { title: string }) => {
    sent.push({ at: clock.now, channel: "push", to: device.endpoint, text: message.title });
    return "sent";
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

const MINUTE = 60_000;
const at = (iso: string) => new Date(iso);
/** Wall-clock times on Friday 4 December 2026, as UTC instants. New York is UTC-5, LA UTC-8. */
const ET = (hhmm: string) => at(`2026-12-04T${hhmm}:00-05:00`);
const PT = (hhmm: string) => at(`2026-12-04T${hhmm}:00-08:00`);

async function sweep(now: Date) {
  clock.now = now.toISOString();
  return runCheckinSweep(now);
}

/** Margaret: 9:00 AM, 2 hours' grace, New York. Sarah (Admin, LA) and Ana (contact, told). */
async function margaret() {
  const f = await family();
  const phone = freshPhone();
  await db
    .update(s.parents)
    .set({
      checkinTime: "09:00",
      graceMinutes: 120,
      seniorTimezone: "America/New_York",
      // Sarah's browser, when she set the check-in up. The senior's own zone wins (Q7).
      setupTimezone: "America/Los_Angeles",
      phone,
    })
    .where(eq(s.parents.id, f.id));
  const endpoint = `https://push.example.com/${randomUUID()}`;
  await db
    .insert(s.pushSubscriptions)
    .values({ userId: f.sarah.user.id, endpoint, p256dh: "p", auth: "a" });
  const [ana] = await db
    .insert(s.emergencyContacts)
    .values({
      parentId: f.id,
      name: "Ana",
      relationship: "neighbor",
      phone: freshPhone(),
      email: `ana-${randomUUID()}@example.com`,
      callOrder: 1,
      notifyOnMiss: true,
    })
    .returning();
  const theirs = new Set([
    phone,
    f.sarah.user.phone,
    f.sarah.user.email,
    endpoint,
    ana.phone,
    ana.email,
  ]);
  return { ...f, phone, endpoint, ana, mine: () => sent.filter((m) => theirs.has(m.to)) };
}

const today = async (parentId: string) =>
  db.select().from(s.checkins).where(eq(s.checkins.parentId, parentId));
const alertRows = async (checkinId: string) =>
  db.select().from(s.alerts).where(eq(s.alerts.checkinId, checkinId));

beforeEach(() => {
  sent.length = 0;
});

describe("flow 1: escalation timing (9:00 AM, 2h grace, senior in New York, child in LA)", () => {
  it(
    "prompts at 9:00 ET, alerts at 11:00 ET, and a sweep every minute changes nothing twice",
    { timeout: 180_000 },
    async () => {
      const m = await margaret();
      const totals = { created: 0, prompted: 0, escalated: 0, purged: 0 };
      const add = (done: typeof totals) => {
        for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += done[key];
      };
      let checkinId = "";

      // Every minute from midnight in New York to 1:00 PM in Los Angeles (4:00 PM in New York).
      for (let t = ET("00:00").getTime(); t <= PT("13:00").getTime(); t += MINUTE) {
        const now = new Date(t);
        if (t === ET("11:00").getTime()) {
          // The escalation minute, run twice at once (two cron calls overlapping).
          const [first, second] = await Promise.all([sweep(now), sweep(now)]);
          add(first);
          add(second);
        } else {
          add(await sweep(now));
        }

        const days = await today(m.id);
        if (t === ET("10:59").getTime()) {
          // A minute before grace ends: still waiting, nobody told.
          expect(days).toHaveLength(1);
          expect(days[0]).toMatchObject({ status: "pending", escalatedAt: null });
          expect(m.mine().filter((x) => x.to !== m.phone)).toEqual([]);
          checkinId = days[0].id;
        }
        if (t === ET("11:00").getTime()) {
          expect(days[0]).toMatchObject({ status: "missed", escalatedAt: ET("11:00") });
        }
      }

      // The morning text: once, at 9:00 AM New York time. Not 9:00 in LA, not 9:00 UTC.
      const prompts = m.mine().filter((x) => x.to === m.phone);
      expect(prompts.map((x) => x.at)).toEqual([ET("09:00").toISOString()]);
      expect(prompts[0].text).toMatch(/^Good morning Margaret — tap to tell your family/);
      expect(ET("09:00")).not.toEqual(PT("09:00"));

      // The cascade: everyone who should hear, once each, all at 11:00 AM New York time.
      const cascade = m.mine().filter((x) => x.to !== m.phone);
      expect(cascade.map((x) => `${x.channel}:${x.to}`).sort()).toEqual(
        [
          `push:${m.endpoint}`,
          `sms:${m.sarah.user.phone}`,
          `sms:${m.ana.phone}`,
          `email:${m.sarah.user.email}`,
          `email:${m.ana.email}`,
        ].sort(),
      );
      expect(new Set(cascade.map((x) => x.at))).toEqual(new Set([ET("11:00").toISOString()]));
      // Tom is a Viewer: never told (Q2).
      expect(sent.some((x) => x.to === m.tom.user.phone || x.to === m.tom.user.email)).toBe(false);

      // One day row, one prompt, one escalation, five alert rows: nothing happened twice.
      expect(await today(m.id)).toHaveLength(1);
      expect(totals).toMatchObject({ created: 1, prompted: 1, escalated: 1 });
      const rows = await alertRows(checkinId);
      expect(rows).toHaveLength(5);
      expect(rows.every((row) => row.status === "sent")).toBe(true);
    },
  );

  it("before her own phone reports a zone, the child's is used, and her own wins once it does", async () => {
    const m = await margaret();
    await db.update(s.parents).set({ seniorTimezone: null }).where(eq(s.parents.id, m.id));
    // Assumed Los Angeles: nothing at 9:00 in New York…
    await sweep(ET("05:00"));
    await sweep(ET("09:00"));
    expect(m.mine()).toEqual([]);
    // …the text at 9:00 in LA.
    await sweep(PT("09:00"));
    expect(m.mine().map((x) => x.at)).toEqual([PT("09:00").toISOString()]);
  });
});

describe("Step 24: escalation under load", () => {
  it(
    "50 parents miss in the same minute: three overlapping sweeps tell everyone once, per channel",
    { timeout: 300_000 },
    async () => {
      const parents = [];
      for (let i = 0; i < 50; i++) parents.push(await margaret());
      await sweep(ET("05:00"));
      await sweep(ET("09:00"));

      // The escalation minute, with the cron doubled and a slow run still going: three at once.
      const started = Date.now();
      const runs = await Promise.all([sweep(ET("11:00")), sweep(ET("11:00")), sweep(ET("11:00"))]);
      const ms = Date.now() - started;
      expect(runs.reduce((n, run) => n + run.escalated, 0)).toBe(50);
      // Done well inside the minute, so the next cron call never queues behind it.
      expect(ms).toBeLessThan(30_000);

      for (const m of parents) {
        const [day] = await today(m.id);
        expect(day).toMatchObject({ status: "missed", escalatedAt: ET("11:00") });
        // One prompt, then the five alerts, once each, and each logged as sent.
        const mine = m.mine().map((x) => `${x.channel}:${x.to}`);
        expect(mine.filter((x) => x === `sms:${m.phone}`)).toHaveLength(1);
        const cascade = mine.filter((x) => x !== `sms:${m.phone}`).sort();
        expect(cascade).toEqual(
          [
            `push:${m.endpoint}`,
            `sms:${m.sarah.user.phone}`,
            `sms:${m.ana.phone}`,
            `email:${m.sarah.user.email}`,
            `email:${m.ana.email}`,
          ].sort(),
        );
        const rows = await alertRows(day.id);
        expect(rows).toHaveLength(5);
        expect(rows.every((row) => row.status === "sent" && row.sentAt)).toBe(true);
      }
      // Across all 50 families: no address got the same kind of message twice.
      const keys = sent.map((x) => `${x.channel}:${x.to}:${x.text}`);
      expect(keys.length).toBe(new Set(keys).size);
      expect(sent).toHaveLength(50 * 6);

      // A sweep a minute later finds nothing left to do.
      expect(await sweep(ET("11:01"))).toMatchObject({ created: 0, prompted: 0, escalated: 0 });
      expect(sent).toHaveLength(50 * 6);
    },
  );
});
