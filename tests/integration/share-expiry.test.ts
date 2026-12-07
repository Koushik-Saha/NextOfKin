import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as links from "@/app/api/v1/parents/[id]/share-links/route";
import { DELETE as revoke } from "@/app/api/v1/share-links/[linkId]/route";
import { GET as openShare } from "@/app/api/v1/share/[token]/route";
import * as s from "@/db/schema";
import { jar } from "../support/cookie-jar";
import { as, call, db, family } from "./world";

// Step 21, flow 2: a share link lives 30 days from creation unless revoked (Q5), every live open
// is one audit row (rule 6), and a dead link's 404 never says why it is dead. Fake clock: Date only.

vi.mock("next/headers", () => ({ cookies: async () => jar }));

const MINUTE = 60_000;
const DAY = 86_400_000;
const T0 = new Date("2026-12-04T15:30:00Z");

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: T0 }));
afterEach(() => vi.useRealTimers());

const setNow = (ms: number) => vi.setSystemTime(new Date(T0.getTime() + ms));
const open = (token: string) => call(openShare, "GET", `/api/v1/share/${token}`, { token });
const views = async (linkId: string) =>
  (
    await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.shareLinkId, linkId), eq(s.auditLog.action, "share_view")))
  ).length;

async function makeLink(f: Awaited<ReturnType<typeof family>>, body: object = {}) {
  as(f.sarah);
  const response = await call(
    links.POST,
    "POST",
    `/api/v1/parents/${f.id}/share-links`,
    { id: f.id },
    body,
  );
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; token: string; expiresAt: string };
}

/** Everything a stranger could compare: status, every header, every byte of the body. */
async function snapshot(response: Response) {
  return {
    status: response.status,
    headers: [...response.headers.entries()],
    body: Buffer.from(await response.arrayBuffer()).toString("hex"),
  };
}

describe("flow 2: share-link expiry", () => {
  it("made without an expiry: alive at 29d 23:59, dead at 30d 00:01 (and at exactly 30 days)", async () => {
    const f = await family();
    const link = await makeLink(f);
    expect(new Date(link.expiresAt)).toEqual(new Date(T0.getTime() + 30 * DAY));

    setNow(30 * DAY - MINUTE);
    expect((await open(link.token)).status).toBe(200);
    setNow(30 * DAY);
    expect((await open(link.token)).status).toBe(404);
    setNow(30 * DAY + MINUTE);
    expect((await open(link.token)).status).toBe(404);
    // Only the one live open was logged.
    expect(await views(link.id)).toBe(1);
  });

  it("revoked: dead the same instant, with no grace", async () => {
    const f = await family();
    const link = await makeLink(f);
    expect((await open(link.token)).status).toBe(200);
    as(f.sarah);
    const revoked = await call(revoke, "DELETE", `/api/v1/share-links/${link.id}`, {
      linkId: link.id,
    });
    expect(revoked.status).toBe(204);
    // Same millisecond: the clock has not moved.
    jar.clear();
    expect((await open(link.token)).status).toBe(404);
    expect(await views(link.id)).toBe(1);
  });

  it("every live open writes exactly one audit row; dead opens write none", async () => {
    const f = await family();
    const link = await makeLink(f);
    for (let i = 1; i <= 5; i += 1) {
      setNow(i * DAY);
      expect((await open(link.token)).status).toBe(200);
      expect(await views(link.id)).toBe(i);
    }
    setNow(31 * DAY);
    for (let i = 0; i < 3; i += 1) expect((await open(link.token)).status).toBe(404);
    expect(await views(link.id)).toBe(5);
  });

  it("expired, revoked, unknown and malformed links get byte-identical 404s", async () => {
    const f = await family();
    const expired = await makeLink(f, { expiresAt: new Date(T0.getTime() + DAY).toISOString() });
    const revokedLink = await makeLink(f);
    as(f.sarah);
    await call(revoke, "DELETE", `/api/v1/share-links/${revokedLink.id}`, {
      linkId: revokedLink.id,
    });
    // A deleted parent's link is dead too.
    const orphan = await makeLink(f);
    setNow(2 * DAY);
    const answers = [
      await snapshot(await open(expired.token)),
      await snapshot(await open(revokedLink.token)),
      await snapshot(await open(randomBytes(32).toString("base64url"))),
      await snapshot(await open("not-a-token")),
    ];
    await db.update(s.parents).set({ deletedAt: new Date() }).where(eq(s.parents.id, f.id));
    answers.push(await snapshot(await open(orphan.token)));
    expect(answers[0].status).toBe(404);
    for (const answer of answers.slice(1)) expect(answer).toEqual(answers[0]);
  });
});
