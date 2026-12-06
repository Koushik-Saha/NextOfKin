import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { GET as cardRoute } from "@/app/api/v1/parents/[id]/emergency-card/route";
import * as linksRoute from "@/app/api/v1/parents/[id]/share-links/route";
import { DELETE as revokeRoute } from "@/app/api/v1/share-links/[linkId]/route";
import { GET as publicRoute } from "@/app/api/v1/share/[token]/route";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { jar } from "../support/cookie-jar";
import { recordUmami } from "../support/umami";

vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const DAY = 86_400_000;
beforeEach(() => jar.clear());

async function account() {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName: "Sarah" })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  const cookie = jar.value;
  return { user, as: () => void (jar.value = cookie) };
}

async function family() {
  const sarah = await account();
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
  return { id, sarah };
}

const ctx = <T>(params: T) => ({ params: Promise.resolve(params) }) as never;
const makeLink = async (id: string, body: object = {}) =>
  linksRoute.POST(
    new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }),
    ctx({ id }),
  );
const open = (token: string) => publicRoute(new Request("http://localhost/x"), ctx({ token }));
const views = (linkId: string) =>
  db
    .select()
    .from(s.auditLog)
    .where(and(eq(s.auditLog.shareLinkId, linkId), eq(s.auditLog.action, "share_view")));

describe("making a link", () => {
  it("shows the token once, stores only its hash, and lasts 30 days by default", async () => {
    const { id } = await family();
    const response = await makeLink(id);
    expect(response.status).toBe(201);
    const made = (await response.json()) as {
      id: string;
      token: string;
      url: string;
      expiresAt: string;
    };
    expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(made.url).toBe(`http://localhost:3000/share/${made.token}`);
    const left = Date.parse(made.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(29.99 * DAY);
    expect(left).toBeLessThanOrEqual(30 * DAY);

    const [row] = await db.select().from(s.shareLinks).where(eq(s.shareLinks.id, made.id));
    expect(row.tokenHash).toBe(
      createHash("sha256").update(`share:${made.token}`).digest("base64url"),
    );
    // Nowhere in the database: not the link row, not the audit log.
    const everything = JSON.stringify([
      row,
      await db.select().from(s.auditLog).where(eq(s.auditLog.parentId, id)),
    ]);
    expect(everything).not.toContain(made.token);
  });

  it("counts a new link as card_shared, and nothing about it", async () => {
    const { id } = await family();
    const umami = recordUmami();
    try {
      expect((await makeLink(id)).status).toBe(201);
      expect(umami.payloads).toEqual([
        { website: "site-1", hostname: "localhost", url: "/", name: "card_shared" },
      ]);
    } finally {
      umami.stop();
    }
  });

  it("takes another expiry in the next year, and refuses one in the past or too far off", async () => {
    const { id } = await family();
    const soon = new Date(Date.now() + 2 * DAY).toISOString();
    const made = await (await makeLink(id, { expiresAt: soon })).json();
    expect(made.expiresAt).toBe(soon);
    expect(
      (await makeLink(id, { expiresAt: new Date(Date.now() - DAY).toISOString() })).status,
    ).toBe(422);
    expect(
      (await makeLink(id, { expiresAt: new Date(Date.now() + 400 * DAY).toISOString() })).status,
    ).toBe(422);
  });
});

describe("opening a link (S05, public)", () => {
  it("opens the card, and writes exactly one audit row per open", async () => {
    const { id } = await family();
    const made = await (await makeLink(id)).json();
    jar.clear();
    for (let i = 1; i <= 2; i += 1) {
      const response = await open(made.token);
      expect(response.status).toBe(200);
      expect((await response.json()).card.profile.fullName).toBe("Margaret Ellis");
      const rows = await views(made.id);
      expect(rows).toHaveLength(i);
      expect(rows[0]).toMatchObject({ parentId: id, actorUserId: null, shareLinkId: made.id });
    }
  });

  it("unknown, revoked and expired all answer the same 404, and nothing is logged", async () => {
    const { id } = await family();
    const revoked = await (await makeLink(id)).json();
    const expired = await (await makeLink(id)).json();
    expect((await revokeRoute(new Request("http://x/"), ctx({ linkId: revoked.id }))).status).toBe(
      204,
    );
    await db
      .update(s.shareLinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(s.shareLinks.id, expired.id));
    jar.clear();
    const answers = await Promise.all(
      [revoked.token, expired.token, "x".repeat(43), "../../etc"].map(async (token) => {
        const response = await open(token);
        return [response.status, await response.text()];
      }),
    );
    expect(new Set(answers.map((a) => JSON.stringify(a)))).toEqual(
      new Set([JSON.stringify([404, '{"error":"not_found"}'])]),
    );
    expect(await views(revoked.id)).toEqual([]);
    expect(await views(expired.id)).toEqual([]);
  });

  it("a deleted parent's link is dead too", async () => {
    const { id } = await family();
    const made = await (await makeLink(id)).json();
    await db.update(s.parents).set({ deletedAt: new Date() }).where(eq(s.parents.id, id));
    expect((await open(made.token)).status).toBe(404);
  });

  it("is not a session: it sets no cookie and opens nothing else", async () => {
    const { id } = await family();
    const made = await (await makeLink(id)).json();
    jar.clear();
    expect((await open(made.token)).status).toBe(200);
    expect(Object.values(jar.values).filter(Boolean)).toEqual([]);
    expect((await cardRoute(new Request("http://x/"), ctx({ id }))).status).toBe(401);
    expect((await linksRoute.GET(new Request("http://x/"), ctx({ id }))).status).toBe(401);
  });
});

describe("the links that still work", () => {
  it("lists who made each, its expiry and when it was last opened; revoked and expired drop off", async () => {
    const { id, sarah } = await family();
    const a = await (await makeLink(id)).json();
    const b = await (await makeLink(id)).json();
    jar.clear();
    await open(a.token);
    sarah.as();
    let list = await (await linksRoute.GET(new Request("http://x/"), ctx({ id }))).json();
    const opened = list.find((l: { id: string }) => l.id === a.id);
    expect(opened).toMatchObject({ createdBy: "Sarah" });
    expect(Date.now() - Date.parse(opened.lastViewedAt)).toBeLessThan(60_000);
    expect(list.find((l: { id: string }) => l.id === b.id).lastViewedAt).toBeNull();

    await revokeRoute(new Request("http://x/"), ctx({ linkId: a.id }));
    list = await (await linksRoute.GET(new Request("http://x/"), ctx({ id }))).json();
    expect(list.map((l: { id: string }) => l.id)).toEqual([b.id]);
    const revocations = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, id), eq(s.auditLog.action, "share.revoked")));
    expect(revocations).toHaveLength(1);
  });

  it("only an Admin of the family can make, list or revoke links", async () => {
    const { id } = await family();
    const made = await (await makeLink(id)).json();
    const viewer = await account();
    const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
    await db
      .insert(s.memberships)
      .values({ circleId: circle.id, userId: viewer.user.id, role: "viewer", status: "active" });
    expect((await makeLink(id)).status).toBe(403);
    expect((await linksRoute.GET(new Request("http://x/"), ctx({ id }))).status).toBe(403);
    expect((await revokeRoute(new Request("http://x/"), ctx({ linkId: made.id }))).status).toBe(
      403,
    );
    await account();
    expect((await revokeRoute(new Request("http://x/"), ctx({ linkId: made.id }))).status).toBe(
      403,
    );
    expect(
      (await revokeRoute(new Request("http://x/"), ctx({ linkId: randomUUID() }))).status,
    ).toBe(404);
    jar.clear();
    expect((await open(made.token)).status).toBe(200);
  });
});

describe("the audit log has one way in", () => {
  it("only src/lib/audit writes to it", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .filter(
        (file) => !file.startsWith(`lib${path.sep}audit`) && !file.startsWith(`db${path.sep}`),
      );
    const writers = files.filter((file) =>
      /insert\(\s*auditLog\s*\)/.test(readFileSync(path.join("src", file), "utf8")),
    );
    expect(writers).toEqual([]);
  });
});
