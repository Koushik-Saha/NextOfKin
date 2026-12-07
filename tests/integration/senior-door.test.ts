import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import {
  getCurrentUser,
  pageGuard,
  requireMembership,
  requireSenior,
  requireUser,
  seniorPageGuard,
} from "@/lib/auth/session";
import { OTP_LOCK_MINUTES, OTP_MAX_ATTEMPTS } from "@/lib/auth/otp";
import {
  enterSeniorCode,
  openSeniorLink,
  readSeniorLink,
  replaceSeniorLink,
  requestSeniorCode,
} from "@/server/senior";
import { jar } from "../support/cookie-jar";
import { as, db, family, freshPhone } from "./world";

// Step 21, flow 4: the senior's way in. A link or a text code, never a password (rule 1); a
// senior session opens senior pages and nothing else; a dead link says whom to call.

const { texts } = vi.hoisted(() => ({ texts: [] as { to: string; body: string }[] }));
vi.mock("@/lib/twilio", async (original) => ({
  ...(await original<typeof import("@/lib/twilio")>()),
  sendSms: async (sms: { to: string; body: string }) => void texts.push(sms),
}));
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  unstable_rethrow: () => {},
}));

afterEach(() => {
  vi.useRealTimers();
  jar.clear();
});

const MINUTE = 60_000;
const T0 = new Date("2026-12-04T15:00:00Z");

/** Margaret, with her phone set so a text code can reach it. */
async function margaret() {
  const f = await family();
  const phone = freshPhone();
  await db.update(s.parents).set({ phone }).where(eq(s.parents.id, f.id));
  return { ...f, phone };
}

/** Asks for a code at `now` and returns it, as the text would carry it. */
async function codeFor(phone: string, now: Date) {
  const send = await requestSeniorCode(phone, null, now);
  if (!send) return null;
  await send();
  return /\d{6}/.exec(texts.filter((t) => t.to === phone).at(-1)!.body)![0];
}
const wrongFrom = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("flow 4: the senior door", () => {
  it("the personal link opens senior pages only: every child page and API turns it away", async () => {
    const m = await margaret();
    as(m.margaret);
    // Only the senior cookie: no account session was made.
    expect(Object.keys(jar.values).filter((name) => jar.values[name])).toEqual([
      "nextofkin_senior",
    ]);
    expect(await requireSenior({ door: "link" })).toMatchObject({ parentId: m.id, door: "link" });
    expect(await seniorPageGuard({ door: ["link", "day"] })).toMatchObject({ parentId: m.id });
    expect(await getCurrentUser()).toBeNull();
    await expect(requireUser()).rejects.toMatchObject({ status: 403 });
    await expect(requireMembership(m.id, "viewer")).rejects.toMatchObject({ status: 403 });
    // A child page sends her back to her own page; it never draws, and never asks her to sign in.
    for (const page of ["/dashboard", `/dashboard/parents/${m.id}/card`, "/dashboard/settings"]) {
      await expect(pageGuard(page, () => requireMembership(m.id, "viewer"))).rejects.toThrow(
        "REDIRECT /senior/checkin",
      );
    }
  });

  it(`a text code: ${OTP_MAX_ATTEMPTS} wrong tries lock the phone, and ${OTP_LOCK_MINUTES} minutes later it works again`, async () => {
    const m = await margaret();
    const code = (await codeFor(m.phone, T0))!;
    for (let i = 1; i < OTP_MAX_ATTEMPTS; i += 1) {
      expect(await enterSeniorCode(m.phone, wrongFrom(code), null, T0)).toEqual({
        status: "wrong",
      });
    }
    expect(await enterSeniorCode(m.phone, wrongFrom(code), null, T0)).toEqual({ status: "locked" });
    // Locked: even the right code fails, and no new code is sent.
    expect(await enterSeniorCode(m.phone, code, null, T0)).toEqual({ status: "locked" });
    // No new code while locked (asked after the one-minute resend wait, so only the lock says no).
    expect(await codeFor(m.phone, new Date(T0.getTime() + 2 * MINUTE))).toBeNull();
    const almost = new Date(T0.getTime() + OTP_LOCK_MINUTES * MINUTE - 1000);
    expect(await enterSeniorCode(m.phone, code, null, almost)).toEqual({ status: "locked" });
    expect(jar.senior).toBeUndefined();

    // Ten minutes after the fifth wrong try: a new code works, and opens her who-can-see page (D9).
    const later = new Date(T0.getTime() + OTP_LOCK_MINUTES * MINUTE);
    const fresh = (await codeFor(m.phone, later))!;
    expect(fresh).toMatch(/^\d{6}$/);
    expect(await enterSeniorCode(m.phone, fresh, null, later)).toEqual({ status: "ok" });
    vi.useFakeTimers({ toFake: ["Date"], now: later });
    expect(await requireSenior()).toMatchObject({ parentId: m.id, door: "otp" });
    // A code is not enough to check in (D9): the button needs a link session.
    await expect(requireSenior({ door: ["link", "day"] })).rejects.toMatchObject({ status: 403 });
  });

  it("a replaced link is dead at once, ends the sessions it opened, and names the Admin to call", async () => {
    const m = await margaret();
    await db.update(s.users).set({ phone: "+12135550142" }).where(eq(s.users.id, m.sarah.user.id));
    const replaced = await replaceSeniorLink({ parentId: m.id, actorUserId: m.sarah.user.id });
    expect(replaced?.url).toMatch(/\/senior\/t\//);

    // The S16 dead-link state: who to call, never an error that blames her.
    expect(await readSeniorLink(m.token)).toEqual({
      alive: false,
      call: { name: "Sarah", phone: "+12135550142" },
    });
    jar.clear();
    expect(await openSeniorLink(m.token)).toBe(false);
    expect(jar.senior).toBeUndefined();
    // The session the old link opened is over, on her phone too.
    as(m.margaret);
    await expect(requireSenior()).rejects.toMatchObject({ status: 401 });
    // A made-up link reveals nobody's number.
    expect(await readSeniorLink("x".repeat(43))).toEqual({ alive: false, call: null });
  });
});
