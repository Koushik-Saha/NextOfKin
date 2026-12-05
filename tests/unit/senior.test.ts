import { randomInt, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { POST as requestRoute } from "@/app/api/v1/auth/phone/otp/request/route";
import { POST as verifyRoute } from "@/app/api/v1/auth/phone/otp/verify/route";
import { GET as me } from "@/app/api/v1/me/route";
import { POST as timezoneRoute } from "@/app/api/v1/senior/timezone/route";
import { GET as openRoute, HEAD as openHead } from "@/app/senior/t/[token]/open/route";
import {
  auditLog,
  circles,
  memberships,
  parents,
  phoneOtps,
  retiredSeniorLinks,
  sessions,
  users,
} from "@/db/schema";
import { guarded } from "@/lib/auth/http";
import { hashCode, hashPhone, hashSeniorLink } from "@/lib/auth/senior-keys";
import {
  createSession,
  getCurrentUser,
  getSeniorSession,
  pageGuard,
  requireMembership,
  requireSenior,
  requireUser,
  seniorPageGuard,
  setSessionCookie,
  type SeniorSession,
  type UserSession,
} from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { sendSms, type Sms } from "@/lib/twilio";
import { phoneSchema } from "@/lib/validation/phone";
import { timezoneSchema } from "@/lib/validation/timezone";
import {
  enterSeniorCode,
  openSeniorLink,
  readSeniorLink,
  replaceSeniorLink,
  requestSeniorCode,
} from "@/server/senior";
import { jar } from "../support/cookie-jar";

const { jobs } = vi.hoisted(() => ({ jobs: [] as (() => Promise<void>)[] }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("next/server", () => ({ after: (job: () => Promise<void>) => void jobs.push(job) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/twilio", () => ({ sendSms: vi.fn() }));

const db = getDb();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date();
const at = (ms: number) => new Date(NOW.getTime() + ms);
const freshPhone = () => `+1${randomInt(2_000_000_000, 10_000_000_000)}`;
const freshIp = () => `test-${randomUUID()}`;
const texts = () => vi.mocked(sendSms).mock.calls.map(([sms]) => sms as Sms);
const codeIn = (sms: Sms) => /\d{6}/.exec(sms.body)![0];
const otherCode = (code: string) => (code === "000000" ? "000001" : "000000");
/** The outcome alone, for tests that do not care who is chosen. */
const enter = async (...args: Parameters<typeof enterSeniorCode>) =>
  (await enterSeniorCode(...args)).status;
const runJobs = async () => {
  for (const job of jobs.splice(0)) await job();
};

beforeEach(() => {
  jar.clear();
  jobs.length = 0;
  vi.mocked(sendSms).mockReset().mockResolvedValue();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function family({ adminPhone = freshPhone() as string | null, phone = freshPhone() } = {}) {
  const [parent] = await db
    .insert(parents)
    .values({
      fullName: "Margaret Ellis",
      dateOfBirth: "1948-03-04",
      primaryLanguage: "English",
      phone,
    })
    .returning();
  const [circle] = await db.insert(circles).values({ parentId: parent.id }).returning();
  const [user] = await db
    .insert(users)
    .values({ email: `${randomUUID()}@example.com`, displayName: "Sarah", phone: adminPhone })
    .returning();
  const [admin, senior] = await db
    .insert(memberships)
    .values([
      { circleId: circle.id, userId: user.id, role: "admin", status: "active" },
      { circleId: circle.id, role: "senior", status: "active" },
    ])
    .returning();
  return { parent, circle, user, admin, senior, phone };
}
type Family = Awaited<ReturnType<typeof family>>;

async function newLink({ parent, user }: Family) {
  const result = await replaceSeniorLink({ parentId: parent.id, actorUserId: user.id });
  return new URL(result!.url!).pathname.split("/").at(-1)!;
}
async function enterByLink(home: Family) {
  const token = await newLink(home);
  expect(await openSeniorLink(token)).toBe(true);
  return token;
}
async function getCode(phone: string, now = NOW) {
  const send = await requestSeniorCode(phone, null, now);
  await send?.();
  return send ? codeIn(texts().at(-1)!) : null;
}
async function enterByCode(home: Family) {
  expect(await enter(home.phone, (await getCode(home.phone))!, null, NOW)).toBe("ok");
}
async function asChild(home: Family) {
  await setSessionCookie(await createSession(db, home.user.id));
}

const childRoutes = {
  me: () => me(),
  viewer: (id: string) =>
    guarded(async () => Response.json(await requireMembership(id, "viewer")))(),
  admin: (id: string) => guarded(async () => Response.json(await requireMembership(id, "admin")))(),
};

describe("senior session", () => {
  it("is exactly the senior, the parent and the door", async () => {
    const home = await family();
    await enterByLink(home);
    expect(await requireSenior()).toEqual({
      kind: "senior",
      membershipId: home.senior.id,
      parentId: home.parent.id,
      door: "link",
    });
  });

  it("shares nothing with a user session that code could mix up", () => {
    expectTypeOf<keyof SeniorSession & keyof UserSession>().toEqualTypeOf<"kind">();
    expectTypeOf<SeniorSession>().not.toExtend<UserSession>();
  });

  it("uses its own locked-down cookie and leaves the child cookie alone", async () => {
    await enterByLink(await family());
    expect(jar.options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    expect(Object.keys(jar.values)).toEqual(["nextofkin_senior"]);
  });

  it.each(["link", "otp"] as const)("by %s: every child API route answers 403", async (door) => {
    const home = await family();
    await (door === "link" ? enterByLink(home) : enterByCode(home));
    for (const [name, call] of Object.entries(childRoutes)) {
      const response = await call(home.parent.id);
      expect([response.status, await response.json()], name).toEqual([403, { error: "forbidden" }]);
    }
    expect(await getCurrentUser()).toBeNull();
  });

  it("is still refused when its value is copied into the child cookie", async () => {
    const home = await family();
    await enterByLink(home);
    jar.value = jar.senior;
    jar.senior = undefined;
    expect(await getCurrentUser()).toBeNull();
    for (const call of Object.values(childRoutes))
      expect((await call(home.parent.id)).status).toBe(403);
  });

  it("a child session copied into the senior cookie is refused by senior pages", async () => {
    const home = await family();
    await asChild(home);
    jar.senior = jar.value;
    jar.value = undefined;
    expect(await getSeniorSession()).toBeNull();
    await expect(requireSenior()).rejects.toMatchObject({ status: 403 });
  });

  it("a forged or altered cookie is nobody", async () => {
    await enterByLink(await family());
    const [id, signature] = jar.senior!.split(".");
    for (const bad of [id, `${id}.x`, `${randomUUID()}.${signature}`, ""]) {
      jar.senior = bad;
      expect(await getSeniorSession()).toBeNull();
      await expect(requireSenior()).rejects.toMatchObject({ status: 401 });
    }
  });

  it("does not affect a child signed in on the same device", async () => {
    const home = await family();
    await asChild(home);
    const before = jar.value;
    await enterByLink(home);
    expect(jar.value).toBe(before);
    expect((await requireUser()).id).toBe(home.user.id);
    expect((await childRoutes.admin(home.parent.id)).status).toBe(200);
    expect((await requireSenior()).membershipId).toBe(home.senior.id);
  });

  it("slides 30 days and ends after 30 days unused", async () => {
    await enterByLink(await family());
    expect(await getSeniorSession(at(29 * DAY))).not.toBeNull();
    expect(await getSeniorSession(at(58 * DAY))).not.toBeNull();
    expect(await getSeniorSession(at(89 * DAY))).toBeNull();
  });

  it.each([
    [
      "the senior is removed",
      (h: Family) =>
        db.update(memberships).set({ status: "removed" }).where(eq(memberships.id, h.senior.id)),
    ],
    [
      "they are no longer the senior, though still an active member",
      async (h: Family) => {
        const [user] = await db
          .insert(users)
          .values({ email: `${randomUUID()}@example.com` })
          .returning();
        await db
          .update(memberships)
          .set({ role: "viewer", userId: user.id })
          .where(eq(memberships.id, h.senior.id));
      },
    ],
    [
      "the parent is deleted",
      (h: Family) =>
        db.update(parents).set({ deletedAt: new Date() }).where(eq(parents.id, h.parent.id)),
    ],
    [
      "the session is revoked",
      (h: Family) =>
        db
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(eq(sessions.membershipId, h.senior.id)),
    ],
  ])("stops at once when %s", async (_name, change) => {
    const home = await family();
    await enterByLink(home);
    const linkCookie = jar.senior;
    await enterByCode(home);
    for (const cookie of [linkCookie, jar.senior]) {
      jar.senior = cookie;
      expect(await getSeniorSession()).not.toBeNull();
    }
    const codeCookie = jar.senior;
    await change(home);
    for (const cookie of [linkCookie, codeCookie]) {
      jar.senior = cookie;
      expect(await getSeniorSession()).toBeNull();
    }
  });
});

describe("pages", () => {
  const child = () => pageGuard("/dashboard", requireUser);

  it("a senior who reaches a child page goes back to their own, with no error and no sign-in", async () => {
    const home = await family();
    await enterByLink(home);
    await expect(child()).rejects.toThrow("REDIRECT /senior/checkin");
    await enterByCode(home);
    await expect(child()).rejects.toThrow("REDIRECT /senior/who-can-see");
  });

  it("a text code opens who-can-see but never check-in (D9)", async () => {
    const home = await family();
    await enterByCode(home);
    expect((await seniorPageGuard({}, "/senior/code")).door).toBe("otp");
    await expect(requireSenior({ door: "link" })).rejects.toMatchObject({ status: 403 });
    await expect(seniorPageGuard({ door: "link" })).rejects.toThrow("REDIRECT /senior/who-can-see");
  });

  it("the link opens both", async () => {
    await enterByLink(await family());
    expect((await seniorPageGuard({ door: "link" })).door).toBe("link");
    expect((await seniorPageGuard({}, "/senior/code")).door).toBe("link");
  });

  it("without a session there is a calm page, never the child sign-in", async () => {
    await expect(seniorPageGuard({ door: "link" })).rejects.toThrow("REDIRECT /senior/start");
    await expect(seniorPageGuard({}, "/senior/code")).rejects.toThrow("REDIRECT /senior/code");
    await asChild(await family());
    await expect(seniorPageGuard({ door: "link" })).rejects.toThrow("REDIRECT /senior/start");
  });

  const find = (folder: string, file: string) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((name) => path.basename(name) === file)
      .map((name) => path.join(folder, name));

  it.each(find("src/app/(child)", "page.tsx"))("%s is guarded", (file) => {
    expect(readFileSync(file, "utf8")).toMatch(/await pageGuard\(/);
  });

  // Signing in, and the public share link (S05, Step 15), are the only routes open to anyone.
  const PUBLIC_ROUTES = ["/auth/", "/share/["];
  it.each(
    find("src/app/api/v1", "route.ts").filter(
      (file) => !PUBLIC_ROUTES.some((p) => file.includes(p)),
    ),
  )("%s is guarded", (file) => {
    expect(readFileSync(file, "utf8")).toMatch(
      /guarded\([\s\S]*await require(User|Membership|Senior|Cron|Twilio)\(/,
    );
  });

  // Spec §4 puts these senior actions under the parent's own addresses; they are the exceptions.
  const SPEC_SENIOR_ROUTES = [
    "api/v1/checkins/respond/route.ts",
    "api/v1/parents/[id]/removal-requests/route.ts",
  ];

  it("only senior code accepts a senior session", () => {
    const users = readdirSync("src/app", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) =>
        /requireSenior|seniorPageGuard/.test(readFileSync(path.join("src/app", file), "utf8")),
      );
    expect(
      users.filter(
        (file) => !/^(senior|api\/v1\/senior)\//.test(file) && !SPEC_SENIOR_ROUTES.includes(file),
      ),
    ).toEqual([]);
  });
});

describe("door a: the personal link", () => {
  const open = (token: string) =>
    openRoute(new Request(`http://localhost/senior/t/${token}/open`), {
      params: Promise.resolve({ token }),
    });

  it("is 32 random bytes, and only its hash is stored", async () => {
    const home = await family();
    const token = await newLink(home);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const [row] = await db.select().from(memberships).where(eq(memberships.id, home.senior.id));
    expect(row.linkTokenHash).toBe(hashSeniorLink(token));
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it("opens the check-in page, again and again", async () => {
    const home = await family();
    const token = await newLink(home);
    expect(await readSeniorLink(token)).toEqual({ alive: true });
    for (let i = 0; i < 3; i++) {
      jar.clear();
      const response = await open(token);
      expect([response.status, response.headers.get("Location")]).toEqual([303, "/senior/checkin"]);
      expect((await getSeniorSession())?.membershipId).toBe(home.senior.id);
    }
  });

  it("survives a change of SESSION_SECRET: seniors are not cut off", async () => {
    const token = await newLink(await family());
    vi.stubEnv("SESSION_SECRET", "another-session-secret-0123456789abcdef");
    expect(await readSeniorLink(token)).toEqual({ alive: true });
    vi.unstubAllEnvs();
  });

  it("replacing it kills the old link, and the sessions it opened, at once", async () => {
    const home = await family();
    const old = await enterByLink(home);
    expect(await getSeniorSession()).not.toBeNull();
    const next = await newLink(home);
    expect(await getSeniorSession()).toBeNull();
    jar.clear();
    expect(await openSeniorLink(old)).toBe(false);
    expect(jar.senior).toBeUndefined();
    expect(await openSeniorLink(next)).toBe(true);
  });

  it("even a change made straight in the database ends its sessions", async () => {
    const home = await family();
    await enterByLink(home);
    await db
      .update(memberships)
      .set({ linkTokenHash: null })
      .where(eq(memberships.id, home.senior.id));
    expect(await getSeniorSession()).toBeNull();
  });

  it("turning it off leaves no working link, and a code session is not touched", async () => {
    const home = await family();
    const token = await newLink(home);
    await enterByCode(home);
    const off = await replaceSeniorLink({
      parentId: home.parent.id,
      actorUserId: home.user.id,
      turnOff: true,
    });
    expect(off).toEqual({ url: null });
    expect((await readSeniorLink(token)).alive).toBe(false);
    expect((await getSeniorSession())?.door).toBe("otp");
  });

  it("one family’s change does nothing to another’s", async () => {
    const [mine, theirs] = [await family(), await family()];
    const token = await enterByLink(theirs);
    await newLink(mine);
    await newLink(mine);
    expect(await readSeniorLink(token)).toEqual({ alive: true });
    expect(await getSeniorSession()).not.toBeNull();
  });

  it("replacing it marks only that senior’s link sessions as ended", async () => {
    const [home, other] = [await family(), await family()];
    await enterByLink(home);
    await enterByCode(home);
    await enterByLink(other);
    await asChild(home);
    await newLink(home);
    const ended = async (where: ReturnType<typeof eq>) =>
      Object.fromEntries(
        (await db.select().from(sessions).where(where)).map((row) => [
          row.door ?? "user",
          row.revokedAt !== null,
        ]),
      );
    expect(await ended(eq(sessions.membershipId, home.senior.id))).toEqual({
      link: true,
      otp: false,
    });
    expect(await ended(eq(sessions.membershipId, other.senior.id))).toEqual({ link: false });
    expect(await ended(eq(sessions.userId, home.user.id))).toEqual({ user: false });
  });

  it("is written to the audit log, without the link", async () => {
    const home = await family();
    const token = await newLink(home);
    await replaceSeniorLink({ parentId: home.parent.id, actorUserId: home.user.id, turnOff: true });
    const lines = await db.select().from(auditLog).where(eq(auditLog.parentId, home.parent.id));
    expect(lines.map((line) => line.action).sort()).toEqual([
      "senior_link.replaced",
      "senior_link.turned_off",
    ]);
    expect(lines.every((line) => line.actorUserId === home.user.id)).toBe(true);
    expect(JSON.stringify(lines)).not.toContain(token);
  });

  it("two Admins replacing it at the same moment leave exactly one working link", async () => {
    const home = await family();
    await newLink(home);
    const tokens = await Promise.all([newLink(home), newLink(home), newLink(home)]);
    const states = await Promise.all(tokens.map(readSeniorLink));
    expect(states.filter((state) => state.alive)).toHaveLength(1);
  });

  it("there is nothing to replace for a parent without a senior, or a deleted one", async () => {
    const home = await family();
    await db.update(parents).set({ deletedAt: new Date() }).where(eq(parents.id, home.parent.id));
    expect(
      await replaceSeniorLink({ parentId: home.parent.id, actorUserId: home.user.id }),
    ).toBeNull();
    expect(
      await replaceSeniorLink({ parentId: randomUUID(), actorUserId: home.user.id }),
    ).toBeNull();
  });

  it("a dead link goes back to its own page, sets no cookie, and that page names the first Admin", async () => {
    const home = await family();
    const [later] = await db
      .insert(users)
      .values({ email: `${randomUUID()}@example.com`, displayName: "David", phone: freshPhone() })
      .returning();
    await db.insert(memberships).values({
      circleId: home.circle.id,
      userId: later.id,
      role: "admin",
      status: "active",
      createdAt: at(MIN),
    });
    const old = await newLink(home);
    await newLink(home);
    const response = await open(old);
    expect([response.status, response.headers.get("Location")]).toEqual([303, `/senior/t/${old}`]);
    expect(jar.senior).toBeUndefined();
    expect(await readSeniorLink(old)).toEqual({
      alive: false,
      call: { name: "Sarah", phone: home.user.phone },
    });
  });

  it("never offers a viewer, an ex-Admin, or an Admin without a number", async () => {
    const home = await family({ adminPhone: null });
    const add = async (role: "viewer" | "admin", status: "active" | "removed") => {
      const [user] = await db
        .insert(users)
        .values({ email: `${randomUUID()}@example.com`, phone: freshPhone() })
        .returning();
      await db
        .insert(memberships)
        .values({ circleId: home.circle.id, userId: user.id, role, status });
    };
    await add("viewer", "active");
    await add("admin", "removed");
    const old = await newLink(home);
    await newLink(home);
    expect(await readSeniorLink(old)).toEqual({ alive: false, call: null });
  });

  it("skips a first Admin without a number for the next one who has it", async () => {
    const home = await family({ adminPhone: null });
    const phone = freshPhone();
    const [david] = await db
      .insert(users)
      .values({ email: `${randomUUID()}@example.com`, displayName: "David", phone })
      .returning();
    await db.insert(memberships).values({
      circleId: home.circle.id,
      userId: david.id,
      role: "admin",
      status: "active",
      createdAt: at(MIN),
    });
    const old = await newLink(home);
    await newLink(home);
    expect(await readSeniorLink(old)).toEqual({ alive: false, call: { name: "David", phone } });
  });

  it("a guessed link reveals nobody’s number", async () => {
    const home = await family();
    await newLink(home);
    await newLink(home);
    const [retired] = await db
      .select()
      .from(retiredSeniorLinks)
      .where(eq(retiredSeniorLinks.membershipId, home.senior.id));
    for (const guess of ["", "x", randomUUID(), retired.tokenHash, "../login", "' or 1=1--"]) {
      expect(await readSeniorLink(guess)).toEqual({ alive: false, call: null });
    }
  });

  it("a deleted parent’s old link reveals nobody’s number", async () => {
    const home = await family();
    const token = await newLink(home);
    await newLink(home);
    await db.update(parents).set({ deletedAt: new Date() }).where(eq(parents.id, home.parent.id));
    expect(await readSeniorLink(token)).toEqual({ alive: false, call: null });
  });

  it("HEAD, which link previews send, opens nothing", () => {
    expect(openHead().status).toBe(204);
    expect(jar.senior).toBeUndefined();
  });
});

describe("door b: a code by text", () => {
  const post = (body: unknown, ip = freshIp()) =>
    new Request("http://localhost/x", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("texts six numbers to the senior’s own phone, and stores neither the code nor the number", async () => {
    const { phone } = await family();
    const code = await getCode(phone);
    expect(code).toMatch(/^\d{6}$/);
    expect(texts()).toEqual([
      { to: phone, body: `Your NextOfKin code is ${code}. It works for 10 minutes.` },
    ]);
    const stored = inspect(await db.select().from(phoneOtps), { depth: null });
    expect(stored).not.toContain(phone);
    expect(stored).not.toContain(`'${code}'`);
  });

  it("answers the same 202 whether or not the phone is known, and only texts a known one", async () => {
    const { phone } = await family();
    for (const number of [phone, freshPhone(), phone]) {
      const response = await requestRoute(post({ phone: number }));
      expect([response.status, await response.json()]).toEqual([202, { sent: true }]);
    }
    expect(texts()).toEqual([]);
    await runJobs();
    expect(texts().map((sms) => sms.to)).toEqual([phone]);
  });

  it("answers before texting, so a real phone is not slower to answer", async () => {
    const { phone } = await family();
    vi.mocked(sendSms).mockReturnValue(new Promise(() => {}));
    expect((await requestRoute(post({ phone }))).status).toBe(202);
  });

  it("the right code opens who-can-see for that parent", async () => {
    const home = await family();
    await requestRoute(post({ phone: home.phone }));
    await runJobs();
    const response = await verifyRoute(post({ phone: home.phone, code: codeIn(texts()[0]) }));
    expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
    expect(await getSeniorSession()).toMatchObject({ parentId: home.parent.id, door: "otp" });
  });

  it("accepts the number and code as people type them", async () => {
    const home = await family();
    const code = (await getCode(home.phone))!;
    const typed = home.phone.replace(/^\+1(...)(...)(....)$/, " ($1) $2-$3 ");
    const response = await verifyRoute(
      post({ phone: typed, code: ` ${code.slice(0, 3)} ${code.slice(3)} ` }),
    );
    expect(response.status).toBe(200);
  });

  it("the same code for two phones is stored as two different hashes", () => {
    expect(hashCode("+12135550147", "123456")).not.toBe(hashCode("+12135550148", "123456"));
  });

  it("a used code leaves nothing behind, and earlier wrong tries are forgiven", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    for (let i = 0; i < 4; i++) await enter(phone, otherCode(code), null, NOW);
    expect(await enter(phone, code, null, NOW)).toBe("ok");
    const [row] = await db
      .select()
      .from(phoneOtps)
      .where(eq(phoneOtps.phoneHash, hashPhone(phone)));
    expect(row).toMatchObject({ codeHash: null, attempts: 0, lockedUntil: null });
  });

  it("works once", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    expect(await enter(phone, code, null, NOW)).toBe("ok");
    expect(await enter(phone, code, null, NOW)).toBe("wrong");
  });

  it("works once, even entered many times at the same moment", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    const tries = await Promise.all(Array.from({ length: 4 }, () => enter(phone, code, null, NOW)));
    expect(tries.filter((result) => result === "ok")).toHaveLength(1);
  });

  it("works until 10 minutes, and not at 10 minutes", async () => {
    const [early, late] = [await family(), await family()];
    const codes = [(await getCode(early.phone))!, (await getCode(late.phone))!];
    expect(await enter(early.phone, codes[0], null, at(10 * MIN - 1))).toBe("ok");
    expect(await enter(late.phone, codes[1], null, at(10 * MIN))).toBe("wrong");
  });

  it("a newer code replaces the older one", async () => {
    const { phone } = await family();
    const old = (await getCode(phone))!;
    let next = old;
    for (let minute = 1; next === old; minute++) next = (await getCode(phone, at(minute * MIN)))!;
    expect(await enter(phone, old, null, at(2 * MIN))).toBe("wrong");
    expect(await enter(phone, next, null, at(2 * MIN))).toBe("ok");
  });

  it("another phone’s code does not work", async () => {
    const [one, two] = [await family(), await family()];
    const code = (await getCode(one.phone))!;
    if (code === (await getCode(two.phone))) return;
    expect(await enter(two.phone, code, null, NOW)).toBe("wrong");
  });

  it("four wrong tries still leave the right one", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    for (let i = 0; i < 4; i++)
      expect(await enter(phone, otherCode(code), null, NOW)).toBe("wrong");
    expect(await enter(phone, code, null, NOW)).toBe("ok");
  });

  it("the fifth wrong try locks for 10 minutes, even against the right code", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    for (let i = 0; i < 4; i++) await enter(phone, otherCode(code), null, NOW);
    expect(await enter(phone, otherCode(code), null, NOW)).toBe("locked");
    expect(await enter(phone, code, null, NOW)).toBe("locked");
    expect(await enter(phone, code, null, at(10 * MIN - 1))).toBe("locked");
    expect(jar.senior).toBeUndefined();
  });

  it("after the lock a new code works and there are five tries again", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    for (let i = 0; i < 5; i++) await enter(phone, otherCode(code), null, NOW);
    expect(await getCode(phone, at(5 * MIN))).toBeNull();
    const later = at(10 * MIN);
    const next = (await getCode(phone, later))!;
    for (let i = 0; i < 4; i++)
      expect(await enter(phone, otherCode(next), null, later)).toBe("wrong");
    expect(await enter(phone, next, null, later)).toBe("ok");
  });

  it("asking for a new code does not give more tries", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    for (let i = 0; i < 4; i++) await enter(phone, otherCode(code), null, NOW);
    const next = (await getCode(phone, at(MIN)))!;
    expect(await enter(phone, otherCode(next), null, at(MIN))).toBe("locked");
  });

  it("guesses sent all at once are still counted", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    const tries = await Promise.all(
      Array.from({ length: 12 }, () => enter(phone, otherCode(code), null, NOW)),
    );
    expect(tries.filter((result) => result === "wrong")).toHaveLength(4);
    expect(tries.filter((result) => result === "locked")).toHaveLength(8);
  });

  it("an unknown phone looks exactly the same: wrong four times, then locked", async () => {
    const results = async (phone: string, request: boolean) => {
      if (request) await requestSeniorCode(phone, null, NOW);
      const seen = [];
      for (let i = 0; i < 6; i++) seen.push(await enter(phone, "000000", null, NOW));
      return seen;
    };
    const expected = ["wrong", "wrong", "wrong", "wrong", "locked", "locked"];
    expect(await results(freshPhone(), true)).toEqual(expected);
    expect(await results(freshPhone(), false)).toEqual(expected);
    const { phone } = await family();
    const code = (await getCode(phone))!;
    if (code !== "000000") expect(await results(phone, false)).toEqual(expected);
  });

  it("asking for a number that matches nobody stores no code at all", async () => {
    const phone = freshPhone();
    await requestSeniorCode(phone, null, NOW);
    const [row] = await db
      .select()
      .from(phoneOtps)
      .where(eq(phoneOtps.phoneHash, hashPhone(phone)));
    expect(row).toMatchObject({ codeHash: null, attempts: 0 });
  });

  it("a phone that matches nobody stores no code, so even the right six numbers open nothing", async () => {
    const phone = freshPhone();
    const { createOtp } = await import("@/lib/auth/otp");
    const code = (await createOtp(db, phone, false, NOW))!;
    expect(await enter(phone, code, null, NOW)).toBe("wrong");
    expect(jar.senior).toBeUndefined();
  });

  it.each([
    [
      "removed senior",
      (h: Family) =>
        db.update(memberships).set({ status: "removed" }).where(eq(memberships.id, h.senior.id)),
    ],
    [
      "deleted parent",
      (h: Family) =>
        db.update(parents).set({ deletedAt: new Date() }).where(eq(parents.id, h.parent.id)),
    ],
    [
      "changed phone",
      (h: Family) =>
        db.update(parents).set({ phone: freshPhone() }).where(eq(parents.id, h.parent.id)),
    ],
  ])("%s: no new code, and a code already sent stops working", async (_name, change) => {
    const [before, after] = [await family(), await family()];
    const code = (await getCode(before.phone))!;
    await change(before);
    await change(after);
    expect(await enter(before.phone, code, null, NOW)).toBe("wrong");
    expect(await getCode(after.phone)).toBeNull();
  });

  it("changing the phone ends sessions opened with the old one", async () => {
    const home = await family();
    await enterByCode(home);
    await db.update(parents).set({ phone: freshPhone() }).where(eq(parents.id, home.parent.id));
    expect(await getSeniorSession()).toBeNull();
  });

  describe("a phone shared by two people", () => {
    async function couple() {
      const phone = freshPhone();
      const [one, two] = [await family({ phone }), await family({ phone })];
      await db
        .update(parents)
        .set({ fullName: "Robert Ellis" })
        .where(eq(parents.id, two.parent.id));
      const people = [
        { id: one.senior.id, name: "Margaret Ellis" },
        { id: two.senior.id, name: "Robert Ellis" },
      ];
      return { phone, one, two, people, code: (await getCode(phone))! };
    }

    it("gets a code, and the right code asks who is there, in name order", async () => {
      const { phone, people, code } = await couple();
      expect(texts().map((sms) => sms.to)).toEqual([phone]);
      expect(await enterSeniorCode(phone, code, null, NOW)).toEqual({ status: "choose", people });
      expect(jar.senior).toBeUndefined();
    });

    it("never shows the names to a wrong code", async () => {
      const { phone, code } = await couple();
      expect(await enterSeniorCode(phone, otherCode(code), null, NOW)).toEqual({ status: "wrong" });
    });

    it("choosing opens that person’s own family, and uses the code up", async () => {
      const { phone, two, code } = await couple();
      expect(await enter(phone, code, null, NOW, two.senior.id)).toBe("ok");
      expect(await getSeniorSession()).toMatchObject({ parentId: two.parent.id, door: "otp" });
      expect(await enter(phone, code, null, NOW, two.senior.id)).toBe("wrong");
    });

    it("being asked does not use up the code or a try", async () => {
      const { phone, one, code } = await couple();
      for (let i = 0; i < 3; i++) await enter(phone, otherCode(code), null, NOW);
      for (let i = 0; i < 6; i++) expect(await enter(phone, code, null, NOW)).toBe("choose");
      expect(await enter(phone, otherCode(code), null, NOW)).toBe("wrong");
      expect(await enter(phone, code, null, NOW, one.senior.id)).toBe("ok");
    });

    it("someone else’s senior cannot be chosen, even with the right code", async () => {
      const { phone, code } = await couple();
      const stranger = await family();
      expect(await enter(phone, code, null, NOW, stranger.senior.id)).toBe("choose");
      expect(await enter(phone, code, null, NOW, randomUUID())).toBe("choose");
      expect(jar.senior).toBeUndefined();
    });

    it("once one of them is gone, the code opens the other one directly", async () => {
      const { phone, one, two, code } = await couple();
      await db
        .update(memberships)
        .set({ status: "removed" })
        .where(eq(memberships.id, two.senior.id));
      expect(await enter(phone, code, null, NOW)).toBe("ok");
      expect((await getSeniorSession())?.membershipId).toBe(one.senior.id);
    });

    it("each one’s session ends if the phone changes for that family", async () => {
      const { phone, one, two, code } = await couple();
      await enter(phone, code, null, NOW, one.senior.id);
      const first = jar.senior;
      await enter(phone, (await getCode(phone, at(MIN)))!, null, at(MIN), two.senior.id);
      await db.update(parents).set({ phone: freshPhone() }).where(eq(parents.id, one.parent.id));
      expect((await getSeniorSession())?.membershipId).toBe(two.senior.id);
      jar.senior = first;
      expect(await getSeniorSession()).toBeNull();
    });

    it("the route answers 409 with the names, and 200 once someone is chosen", async () => {
      const { phone, two, people, code } = await couple();
      const post = (body: object) =>
        verifyRoute(
          new Request("http://localhost/x", {
            method: "POST",
            body: JSON.stringify({ phone, code, ...body }),
          }),
        );
      const asked = await post({});
      expect([asked.status, await asked.json()]).toEqual([409, { choose: people }]);
      expect((await post({ person: "not-an-id" })).status).toBe(400);
      expect((await post({ person: two.senior.id })).status).toBe(200);
    });
  });

  it("an Admin’s own phone does not get a senior code", async () => {
    const home = await family();
    expect(await getCode(home.user.phone!)).toBeNull();
  });

  it("limits: 60 seconds between codes and 5 an hour per phone, 20 an hour per connection", async () => {
    const { phone } = await family();
    const ask = (ms: number) => getCode(phone, at(ms));
    expect(await ask(0)).not.toBeNull();
    expect(await ask(MIN - 1)).toBeNull();
    for (const minute of [1, 2, 3, 4]) expect(await ask(minute * MIN)).not.toBeNull();
    expect(await ask(30 * MIN)).toBeNull();

    const ip = freshIp();
    for (let i = 0; i < 20; i++) await requestSeniorCode(freshPhone(), ip);
    expect(await requestSeniorCode((await family()).phone, ip)).toBeNull();
  });

  it("limits tries per connection, so many phones cannot be tried from one place", async () => {
    const ip = freshIp();
    for (let i = 0; i < 60; i++) await enter(freshPhone(), "000000", ip);
    const { phone } = await family();
    expect(await enter(phone, (await getCode(phone))!, ip)).toBe("locked");
  });

  it("the route says wrong as 401 and locked as 429, without saying why", async () => {
    const { phone } = await family();
    const code = (await getCode(phone))!;
    const answers = [];
    for (let i = 0; i < 5; i++) {
      const response = await verifyRoute(post({ phone, code: otherCode(code) }));
      answers.push([response.status, await response.json()]);
    }
    expect(answers.slice(0, 4)).toEqual(Array(4).fill([401, { error: "wrong_code" }]));
    expect(answers[4]).toEqual([429, { error: "locked" }]);
  });

  it.each(["not json", "null", {}, { phone: "" }, { phone: "123" }, { phone: ["+12135550147"] }])(
    "refuses %j and does nothing",
    async (body) => {
      expect((await requestRoute(post(body))).status).toBe(400);
      expect((await verifyRoute(post(body))).status).toBe(400);
      expect(jobs).toEqual([]);
    },
  );

  it.each(["", "12345", "1234567", "12a456", "１２３４５６"])(
    "refuses %j as a code, without using up a try",
    async (code) => {
      const { phone } = await family();
      expect((await verifyRoute(post({ phone, code }))).status).toBe(400);
    },
  );

  it("a failed text is never logged with the number or the code", async () => {
    const { phone } = await family();
    vi.mocked(sendSms).mockImplementation(async ({ to, body }) => {
      throw new Error(`${to} ${body}`);
    });
    await requestRoute(post({ phone }));
    await runJobs();
    const logged = inspect(vi.mocked(console.error).mock.calls, { depth: null });
    expect(logged).toContain("Text message failed");
    expect(logged).not.toContain(phone);
    expect(logged).not.toMatch(/\d{6}/);
  });
});

describe("time zone (Q7)", () => {
  const report = (timezone: unknown) =>
    timezoneRoute(
      new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ timezone }) }),
    );
  const saved = async (home: Family) =>
    (await db.select().from(parents).where(eq(parents.id, home.parent.id)))[0].seniorTimezone;

  it.each(["link", "otp"] as const)("is saved from a senior’s page opened by %s", async (door) => {
    const [home, other] = [await family(), await family()];
    await (door === "link" ? enterByLink(home) : enterByCode(home));
    expect((await report("America/Los_Angeles")).status).toBe(204);
    expect(await saved(home)).toBe("America/Los_Angeles");
    expect(await saved(other)).toBeNull();
  });

  it("cannot be set by a child, or by nobody", async () => {
    expect((await report("America/New_York")).status).toBe(401);
    const home = await family();
    await asChild(home);
    expect((await report("America/New_York")).status).toBe(403);
    expect(await saved(home)).toBeNull();
  });

  it("is not taken from a child’s device that is trying the link", async () => {
    const home = await family();
    await enterByLink(home);
    await report("America/Los_Angeles");
    await asChild(home);
    expect((await report("Europe/London")).status).toBe(204);
    expect(await saved(home)).toBe("America/Los_Angeles");
  });

  it.each([
    "America/Los_Angeles",
    "America/Argentina/Buenos_Aires",
    "Asia/Kolkata",
    "Etc/GMT+5",
    "UTC",
  ])("accepts %s", (zone) => {
    expect(timezoneSchema.safeParse(zone).success).toBe(true);
  });

  it.each([
    "",
    "Mars/Olympus",
    "+05:00",
    "-08:00",
    "America/Los_Angeles'; drop table parents",
    "x".repeat(65),
    null,
    5,
  ])("refuses %j", async (zone) => {
    const home = await family();
    await enterByLink(home);
    expect((await report(zone)).status).toBe(400);
    expect(await saved(home)).toBeNull();
  });
});

describe("phone numbers", () => {
  it.each([
    ["(213) 555-0147", "+12135550147"],
    ["213.555.0147", "+12135550147"],
    ["1 213 555 0147", "+12135550147"],
    ["+1 (213) 555-0147", "+12135550147"],
    ["+44 20 7946 0958", "+442079460958"],
  ])("reads %j as %s", (typed, expected) => {
    expect(phoneSchema.parse(typed)).toBe(expected);
  });

  it.each([
    "",
    "555-0147",
    "0135550147",
    "+0123456789",
    "213555014x",
    "+1".padEnd(20, "2"),
    "213555014７",
  ])("refuses %j", (typed) => {
    expect(phoneSchema.safeParse(typed).success).toBe(false);
  });
});
