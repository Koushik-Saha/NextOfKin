import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as logout } from "@/app/api/v1/auth/logout/route";
import { POST as requestLink } from "@/app/api/v1/auth/magic-link/route";
import { GET as verify, HEAD as verifyHead } from "@/app/api/v1/auth/verify/route";
import { GET as me } from "@/app/api/v1/me/route";
import {
  circles,
  magicLinkTokens,
  memberships,
  parents,
  rateLimitEvents,
  sessions,
  users,
} from "@/db/schema";
import { guarded } from "@/lib/auth/http";
import {
  consumeMagicLinkToken,
  createMagicLinkToken,
  hashMagicLinkToken,
} from "@/lib/auth/magic-link";
import { safeNextPath } from "@/lib/auth/next-path";
import { takeRateLimit } from "@/lib/auth/rate-limit";
import {
  createSession,
  getCurrentUser,
  pageGuard,
  requireMembership,
  requireUser,
  revokeUserSessions,
  setSessionCookie,
} from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { sendEmail, type Email } from "@/lib/email";
import { magicLinkEmail } from "@/lib/email/magic-link-email";
import { requestMagicLink, signInWithToken } from "@/server/auth";
import { jar } from "../support/cookie-jar";

vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("next/navigation", () => ({
  // Next's redirect and notFound errors pass through the route wrapper untouched.
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && /^(REDIRECT|NOT_FOUND)/.test(error.message)) throw error;
  },
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));

const db = getDb();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
type MemberStatus = (typeof memberships.$inferSelect)["status"];
const PARENT = {
  fullName: "Margaret Ellis",
  dateOfBirth: "1948-03-04",
  primaryLanguage: "English",
};
const NOW = new Date("2026-12-01T12:00:00Z");
const at = (ms: number) => new Date(NOW.getTime() + ms);
const freshEmail = () => `${randomUUID()}@example.com`;
const freshIp = () => `test-${randomUUID()}`;
const sent = () => vi.mocked(sendEmail).mock.calls.map(([email]) => email as Email);

beforeEach(() => {
  jar.clear();
  vi.mocked(sendEmail).mockReset().mockResolvedValue();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function signIn(email = freshEmail()) {
  const token = await createMagicLinkToken(db, email);
  expect(await signInWithToken(token)).toBe(true);
  const [user] = await db.select().from(users).where(eq(users.email, email));
  return user;
}

describe("magic-link tokens", () => {
  it("are 32 random bytes, and only their hash is stored", async () => {
    const email = freshEmail();
    const token = await createMagicLinkToken(db, email, NOW);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const [row] = await db.select().from(magicLinkTokens).where(eq(magicLinkTokens.email, email));
    expect(row.tokenHash).toBe(hashMagicLinkToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({ userId: null, usedAt: null, expiresAt: at(15 * MIN) });
  });

  it("work until 15 minutes, and not at 15 minutes", async () => {
    const early = await createMagicLinkToken(db, freshEmail(), NOW);
    const late = await createMagicLinkToken(db, freshEmail(), NOW);
    expect(await consumeMagicLinkToken(db, early, at(15 * MIN - 1))).not.toBeNull();
    expect(await consumeMagicLinkToken(db, late, at(15 * MIN))).toBeNull();
  });

  it("work once, even when used many times at the same moment", async () => {
    const token = await createMagicLinkToken(db, freshEmail(), NOW);
    const tries = await Promise.all(
      Array.from({ length: 8 }, () => consumeMagicLinkToken(db, token, NOW)),
    );
    expect(tries.filter(Boolean)).toHaveLength(1);
    expect(await consumeMagicLinkToken(db, token, NOW)).toBeNull();
  });

  it("reject anything that is not a real token, including the stored hash", async () => {
    const token = await createMagicLinkToken(db, freshEmail(), NOW);
    for (const bad of ["", "x", token.slice(1), hashMagicLinkToken(token)]) {
      expect(await consumeMagicLinkToken(db, bad, NOW)).toBeNull();
    }
  });

  it("create the user on first use and find the same user after that", async () => {
    const email = freshEmail();
    const first = await consumeMagicLinkToken(db, await createMagicLinkToken(db, email, NOW), NOW);
    const second = await consumeMagicLinkToken(db, await createMagicLinkToken(db, email, NOW), NOW);
    expect(first?.isNew).toBe(true);
    expect(second).toEqual({ userId: first!.userId, isNew: false });
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(1);
    const rows = await db.select().from(magicLinkTokens).where(eq(magicLinkTokens.email, email));
    expect(rows.every((row) => row.userId === first!.userId)).toBe(true);
  });

  it("count a sign-up once: the first sign-in of a new account, not the ones after", async () => {
    vi.stubEnv("UMAMI_SCRIPT_URL", "https://stats.example/script.js");
    vi.stubEnv("UMAMI_WEBSITE_ID", "site-1");
    const sentTo = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
    try {
      const email = freshEmail();
      await signIn(email);
      await signIn(email);
      const events = sentTo.mock.calls.map(
        ([, init]) => JSON.parse(init!.body as string).payload as Record<string, unknown>,
      );
      expect(events).toEqual([expect.objectContaining({ name: "signup_completed" })]);
      expect(JSON.stringify(events)).not.toContain(email);
    } finally {
      vi.unstubAllEnvs();
      sentTo.mockRestore();
    }
  });

  it("are not used up if the session cannot be created", async () => {
    const token = await createMagicLinkToken(db, freshEmail());
    await db.execute("alter table sessions rename to sessions_away");
    await expect(signInWithToken(token)).rejects.toThrow();
    await db.execute("alter table sessions_away rename to sessions");
    expect(await signInWithToken(token)).toBe(true);
  });
});

describe("POST /api/v1/auth/magic-link", () => {
  const post = (body: unknown, ip = freshIp()) =>
    requestLink(
      new Request("http://evil.example/api/v1/auth/magic-link", {
        method: "POST",
        headers: { "x-forwarded-for": `1.2.3.4, ${ip}` },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
  const answer = async (response: Response) => [response.status, await response.json()];

  it("answers the same 202 for known, unknown, rate-limited and unsendable addresses", async () => {
    const known = (await signIn()).email;
    const expected = [202, { sent: true }];
    expect(await answer(await post({ email: known }))).toEqual(expected);
    expect(await answer(await post({ email: freshEmail() }))).toEqual(expected);
    expect(await answer(await post({ email: known }))).toEqual(expected);
    expect(sent()).toHaveLength(2);
    vi.mocked(sendEmail).mockRejectedValue(new Error("mail is down"));
    expect(await answer(await post({ email: freshEmail() }))).toEqual(expected);
  });

  it("does not create a user until the link is used", async () => {
    const email = freshEmail();
    await post({ email });
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0);
  });

  it("treats spelling variants as one address", async () => {
    const email = freshEmail();
    await post({ email: `  ${email.toUpperCase()} ` });
    expect(sent()[0].to).toBe(email);
  });

  it("emails a link to our own site, whatever Host the request claimed", async () => {
    await post({ email: freshEmail(), next: "/parents/1?tab=card" });
    const link = new URL(/http\S+/.exec(sent()[0].text)![0]);
    expect(link.origin + link.pathname).toBe("http://localhost:3000/api/v1/auth/verify");
    expect(link.searchParams.get("next")).toBe("/parents/1?tab=card");
  });

  it("drops a next that leaves the site", async () => {
    await post({ email: freshEmail(), next: "https://evil.example" });
    expect(sent()[0].text).not.toContain("evil.example");
  });

  it.each([
    "not json",
    "null",
    {},
    { email: "" },
    { email: "nope" },
    { email: ["a@b.co"] },
    { email: "a@b.co\nBcc: x@y.co" },
  ])("rejects %j and sends nothing", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(sent()).toHaveLength(0);
  });

  it("limits by the last forwarded address, which the caller cannot write", async () => {
    const ip = freshIp();
    for (let i = 0; i < 21; i++) await post({ email: freshEmail() }, ip);
    expect(sent()).toHaveLength(20);
  });

  it("fails loudly, for everyone, when the app is not configured", async () => {
    vi.stubEnv("MAGIC_LINK_SECRET", "replace-with-a-long-random-value");
    await expect(post({ email: freshEmail() })).rejects.toThrow("MAGIC_LINK_SECRET");
    vi.unstubAllEnvs();
    vi.stubEnv("APP_URL", "");
    await expect(post({ email: freshEmail() })).rejects.toThrow("APP_URL");
    vi.unstubAllEnvs();
  });

  it("never logs the address or the link", async () => {
    const email = freshEmail();
    vi.mocked(sendEmail).mockRejectedValue(new Error(`failed for ${email}`));
    await post({ email });
    // inspect, not JSON.stringify: an Error turns into "{}" in JSON, which would hide a leak.
    const logged = inspect(vi.mocked(console.error).mock.calls, { depth: null });
    expect(logged).toContain("Magic link request failed");
    expect(logged).not.toContain(email);
  });
});

describe("the email", () => {
  const email = magicLinkEmail("a@example.com", "https://x.test/?a=1&b=<\"'", 15);
  it("has one link, the expiry, and what to do if it was not you", () => {
    expect(email.html.match(/<a /g)).toHaveLength(1);
    for (const body of [email.text, email.html]) {
      expect(body).toContain("15 minutes");
      expect(body).toContain("If you didn’t ask for this, ignore it.");
    }
  });
  it("escapes the link", () => {
    expect(email.html).not.toMatch(/b=<|&b=/);
  });
});

describe("rate limits", () => {
  it("60 second cooldown, then 5 an hour, per address", async () => {
    const email = freshEmail();
    const ask = (ms: number) => requestMagicLink(email, null, undefined, at(ms));
    await ask(0);
    await ask(MIN - 1);
    expect(sent()).toHaveLength(1);
    for (const minute of [1, 2, 3, 4]) await ask(minute * MIN);
    expect(sent()).toHaveLength(5);
    await ask(30 * MIN);
    expect(sent()).toHaveLength(5);
    await ask(60 * MIN + 1);
    expect(sent()).toHaveLength(6);
  });

  it("one address being limited does not affect another", async () => {
    await requestMagicLink(freshEmail(), null);
    await requestMagicLink(freshEmail(), null);
    expect(sent()).toHaveLength(2);
  });

  it("holds when many requests arrive at once", async () => {
    const key = randomUUID();
    const limits = [{ key, max: 3, windowMs: 60 * MIN }];
    const results = await Promise.all(Array.from({ length: 10 }, () => takeRateLimit(db, limits)));
    expect(results.filter(Boolean)).toHaveLength(3);
  });

  it("requests that reach the lock out of order are not refused (a limit without a waiting period)", async () => {
    const key = randomUUID();
    const limits = [{ key, max: 20, windowMs: 60 * MIN }];
    // The second request took its time 50 ms earlier but got its turn later.
    expect(await takeRateLimit(db, limits, NOW)).toBe(true);
    expect(await takeRateLimit(db, limits, new Date(NOW.getTime() - 50))).toBe(true);
  });

  it("a waiting period still applies to requests that reach the lock out of order", async () => {
    const key = randomUUID();
    const limits = [{ key, max: 20, windowMs: 60 * MIN, cooldownMs: MIN }];
    expect(await takeRateLimit(db, limits, NOW)).toBe(true);
    expect(await takeRateLimit(db, limits, new Date(NOW.getTime() - 50))).toBe(false);
  });

  it("two people at one address asking at the same moment both get their link", async () => {
    const ip = freshIp();
    await Promise.all(Array.from({ length: 6 }, () => requestMagicLink(freshEmail(), ip)));
    expect(sent()).toHaveLength(6);
  });

  it("a refused request does not use up any other limit", async () => {
    const [full, spare] = [randomUUID(), randomUUID()];
    await takeRateLimit(db, [{ key: full, max: 1, windowMs: MIN }]);
    const both = [
      { key: spare, max: 1, windowMs: MIN },
      { key: full, max: 1, windowMs: MIN },
    ];
    expect(await takeRateLimit(db, both)).toBe(false);
    expect(await takeRateLimit(db, [both[0]])).toBe(true);
  });

  it("stores neither the address nor the IP", async () => {
    const [email, ip] = [freshEmail(), freshIp()];
    await requestMagicLink(email, ip);
    const stored = JSON.stringify(await db.select().from(rateLimitEvents));
    expect(stored).not.toContain(email);
    expect(stored).not.toContain(ip);
  });
});

describe("GET /api/v1/auth/verify", () => {
  const open = (query: string) =>
    verify(new Request(`http://localhost/api/v1/auth/verify${query}`));

  it("signs in, sets a locked-down cookie and goes to the dashboard", async () => {
    const email = freshEmail();
    const response = await open(`?token=${await createMagicLinkToken(db, email)}`);
    expect([response.status, response.headers.get("Location")]).toEqual([303, "/dashboard"]);
    expect(jar.options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    expect((await getCurrentUser())?.email).toBe(email);
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("goes to next when it is a page of ours, and to the dashboard when it is not", async () => {
    const go = async (next: string) =>
      (
        await open(
          `?token=${await createMagicLinkToken(db, freshEmail())}&next=${encodeURIComponent(next)}`,
        )
      ).headers.get("Location");
    expect(await go("/parents/1")).toBe("/parents/1");
    expect(await go("//evil.example")).toBe("/dashboard");
  });

  it("sends used, expired, unknown and missing tokens to the expired state, without a cookie", async () => {
    const used = await createMagicLinkToken(db, freshEmail());
    await open(`?token=${used}`);
    jar.clear();
    const expired = await createMagicLinkToken(db, freshEmail(), new Date(Date.now() - 16 * MIN));
    for (const query of [`?token=${used}`, `?token=${expired}`, "?token=nope", "?token=", ""]) {
      expect((await open(query)).headers.get("Location")).toBe("/login?error=expired");
    }
    expect(jar.options).toBeUndefined();
  });

  it("HEAD, which mail scanners send, does not use up the link", async () => {
    const token = await createMagicLinkToken(db, freshEmail());
    expect(verifyHead().status).toBe(204);
    expect((await open(`?token=${token}`)).headers.get("Location")).toBe("/dashboard");
  });
});

describe("safeNextPath", () => {
  it.each(["/dashboard", "/parents/1?tab=card", "/a/b-c"])("keeps %s", (path) => {
    expect(safeNextPath(path)).toBe(path);
  });
  it.each([
    undefined,
    ["/a"],
    "",
    "dashboard",
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/..//evil.example",
    "/.//evil.example",
    "javascript:alert(1)",
    "/api/v1/auth/logout",
    "/login",
    "/login?next=/login",
    "/a/../api/v1/me",
    `/${"a".repeat(600)}`,
  ])("replaces %j with the dashboard", (path) => {
    expect(safeNextPath(path)).toBe("/dashboard");
  });
});

describe("sessions", () => {
  it("slide 30 days from last use, and end after 30 days unused", async () => {
    const user = await signIn();
    await setSessionCookie(await createSession(db, user.id, NOW));
    expect(await getCurrentUser(at(29 * DAY))).not.toBeNull();
    expect(await getCurrentUser(at(58 * DAY))).not.toBeNull();
    expect(await getCurrentUser(at(88 * DAY))).toBeNull();
  });

  it("do not last 30 days unused", async () => {
    const user = await signIn();
    await setSessionCookie(await createSession(db, user.id, NOW));
    expect(await getCurrentUser(at(30 * DAY))).toBeNull();
  });

  it("reject forged, altered, unsigned and malformed cookies", async () => {
    await signIn();
    const good = jar.value!;
    const [id, signature] = good.split(".");
    const other = await createSession(db, (await signIn()).id);
    for (const bad of [
      id,
      `${id}.`,
      `${other}.${signature}`,
      `${id}.${signature}x`,
      `${good}.x`,
      "x.y",
      "",
      "' or 1=1--",
    ]) {
      jar.value = bad;
      expect(await getCurrentUser(), bad).toBeNull();
    }
    jar.value = good;
    expect(await getCurrentUser()).not.toBeNull();
  });

  it("stop working everywhere at once when revoked, for that person only", async () => {
    const user = await signIn();
    const theirs = jar.value!;
    const other = await signIn();
    const othersCookie = jar.value!;
    await revokeUserSessions(db, user.id);
    jar.value = theirs;
    expect(await getCurrentUser()).toBeNull();
    jar.value = othersCookie;
    expect((await getCurrentUser())?.id).toBe(other.id);
  });

  it("logout answers 204, clears the cookie and kills a copied cookie", async () => {
    const user = await signIn();
    const copy = jar.value!;
    expect((await logout()).status).toBe(204);
    expect(jar.value).toBeUndefined();
    jar.value = copy;
    expect(await getCurrentUser()).toBeNull();
    const rows = await db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(rows.every((row) => row.revokedAt)).toBe(true);
  });

  it("logout is safe without a session", async () => {
    expect((await logout()).status).toBe(204);
  });
});

describe("GET /api/v1/me", () => {
  it("returns exactly id, email and displayName", async () => {
    const user = await signIn();
    const response = await me();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: user.id, email: user.email, displayName: null });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("is 401 when signed out", async () => {
    const response = await me();
    expect([response.status, await response.json()]).toEqual([401, { error: "unauthenticated" }]);
  });
});

describe("membership guard", () => {
  const probe = (minRole: "viewer" | "admin") =>
    guarded(async (parentId: string) =>
      Response.json((await requireMembership(parentId, minRole)).membership),
    );
  const [viewerProbe, adminProbe] = [probe("viewer"), probe("admin")];

  async function family() {
    const [parent] = await db.insert(parents).values(PARENT).returning();
    const [circle] = await db.insert(circles).values({ parentId: parent.id }).returning();
    const join = (userId: string, role: "viewer" | "admin", status: MemberStatus = "active") =>
      db.insert(memberships).values({ circleId: circle.id, userId, role, status });
    return { parent, circle, join };
  }

  it("lets a viewer view, but not through an admin-only route", async () => {
    const { parent, join } = await family();
    await join((await signIn()).id, "viewer");
    expect((await viewerProbe(parent.id)).status).toBe(200);
    expect((await adminProbe(parent.id)).status).toBe(403);
  });

  it("lets an admin through both", async () => {
    const { parent, join } = await family();
    await join((await signIn()).id, "admin");
    expect((await viewerProbe(parent.id)).status).toBe(200);
    expect((await adminProbe(parent.id)).status).toBe(200);
  });

  it("an admin of one family is a stranger to another family that has its own members", async () => {
    const [mine, theirs] = [await family(), await family()];
    const stranger = await signIn();
    const theirAdmin = await signIn();
    const theirCookie = jar.value!;
    await theirs.join(theirAdmin.id, "admin");
    await theirs.join((await signIn()).id, "viewer");
    await mine.join(stranger.id, "admin");

    await setSessionCookie(await createSession(db, stranger.id));
    expect((await viewerProbe(theirs.parent.id)).status).toBe(403);
    expect((await adminProbe(theirs.parent.id)).status).toBe(403);
    expect((await adminProbe(mine.parent.id)).status).toBe(200);

    jar.value = theirCookie;
    expect((await adminProbe(theirs.parent.id)).status).toBe(200);
    expect((await viewerProbe(mine.parent.id)).status).toBe(403);
  });

  it("a viewer is not lifted to admin by someone else’s role in the same family", async () => {
    const { parent, join } = await family();
    await join((await signIn()).id, "admin");
    await join((await signIn()).id, "viewer");
    expect((await viewerProbe(parent.id)).status).toBe(200);
    expect((await adminProbe(parent.id)).status).toBe(403);
  });

  it("gives every kind of no the same 403 answer", async () => {
    const { parent, join } = await family();
    const deleted = await family();
    const user = await signIn();
    await deleted.join(user.id, "admin");
    await db
      .update(parents)
      .set({ deletedAt: new Date() })
      .where(eq(parents.id, deleted.parent.id));
    for (const id of [parent.id, deleted.parent.id, randomUUID(), "not-a-uuid", "' or 1=1--"]) {
      const response = await viewerProbe(id);
      expect([response.status, await response.json()]).toEqual([403, { error: "forbidden" }]);
    }
    await join(user.id, "viewer");
    expect((await viewerProbe(parent.id)).status).toBe(200);
  });

  it.each(["invited", "declined", "removed"] as const)(
    "a membership that is %s opens nothing",
    async (status) => {
      const { parent, join } = await family();
      await join((await signIn()).id, "admin", status);
      expect((await viewerProbe(parent.id)).status).toBe(403);
      expect((await adminProbe(parent.id)).status).toBe(403);
    },
  );

  it("an active member loses access the moment they are marked removed", async () => {
    const { parent, join } = await family();
    const user = await signIn();
    await join(user.id, "admin");
    expect((await adminProbe(parent.id)).status).toBe(200);
    await db.update(memberships).set({ status: "removed" }).where(eq(memberships.userId, user.id));
    expect((await adminProbe(parent.id)).status).toBe(403);
  });

  it("is 401 when signed out, before anything else is checked", async () => {
    expect((await viewerProbe("not-a-uuid")).status).toBe(401);
  });

  it("removal takes effect on the very next request", async () => {
    const { parent, join } = await family();
    const user = await signIn();
    await join(user.id, "admin");
    expect((await adminProbe(parent.id)).status).toBe(200);
    await db.delete(memberships).where(eq(memberships.userId, user.id));
    expect((await adminProbe(parent.id)).status).toBe(403);
  });

  it("does not turn real failures into 401 or 403: they are a 500 that says nothing", async () => {
    const response = await guarded(async () => Promise.reject(new Error("boom")))();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "server" });
  });

  it("pages: signed out goes to sign-in and comes back; not allowed looks missing", async () => {
    await expect(pageGuard("/parents/1?tab=card", requireUser)).rejects.toThrow(
      "REDIRECT /login?next=%2Fparents%2F1%3Ftab%3Dcard",
    );
    const { parent } = await family();
    await signIn();
    await expect(pageGuard("/x", () => requireMembership(parent.id, "viewer"))).rejects.toThrow(
      "NOT_FOUND",
    );
  });
});

describe("tables that protect sign-in", () => {
  it("allow one membership per person per circle, one circle per parent, one user per email", async () => {
    const user = await signIn();
    const [parent] = await db.insert(parents).values(PARENT).returning();
    const [circle] = await db.insert(circles).values({ parentId: parent.id }).returning();
    const member = { circleId: circle.id, userId: user.id, role: "viewer" as const };
    await db.insert(memberships).values(member);
    await expect(db.insert(memberships).values(member)).rejects.toThrow();
    await expect(db.insert(circles).values({ parentId: parent.id })).rejects.toThrow();
    await expect(db.insert(users).values({ email: user.email })).rejects.toThrow();
  });
});
