import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { GET as cardRoute } from "@/app/api/v1/parents/[id]/emergency-card/route";
import * as requestsRoute from "@/app/api/v1/parents/[id]/removal-requests/route";
import { PATCH as answerRoute } from "@/app/api/v1/parents/[id]/removal-requests/[requestId]/route";
import * as memberRoute from "@/app/api/v1/members/[memberId]/route";
import * as s from "@/db/schema";
import {
  createSeniorSession,
  createSession,
  setSeniorCookie,
  setSessionCookie,
} from "@/lib/auth/session";
import { hashPhone } from "@/lib/auth/senior-keys";
import { getDb } from "@/lib/db";
import { whoCanSee } from "@/server/removal-requests";
import { openSeniorLink } from "@/server/senior";
import { jar } from "../support/cookie-jar";

const { sendPush, sendEmail } = vi.hoisted(() => ({
  sendPush: vi.fn<(device: unknown, message: { title: string }) => Promise<"sent" | "gone">>(
    async () => "sent",
  ),
  sendEmail: vi.fn<(email: { to: string; subject: string }) => Promise<void>>(async () => {}),
}));
vi.mock("@/lib/push", () => ({ sendPush, vapidPublicKey: () => null }));
vi.mock("@/lib/email", () => ({ sendEmail }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
beforeEach(() => {
  jar.clear();
  sendPush.mockClear();
  sendEmail.mockClear();
});

async function account(displayName: string | null) {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  const cookie = jar.value;
  return { user, as: () => void ((jar.values = {}), (jar.value = cookie)) };
}

/** Sarah (Admin, phone alerts on), Tom (Admin, son), Dan (Viewer, nephew) and Margaret's link. */
async function circle() {
  const sarah = await account("Sarah");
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
  await db.insert(s.pushSubscriptions).values({
    userId: sarah.user.id,
    endpoint: `https://push.example.com/${randomUUID()}`,
    p256dh: "p",
    auth: "a",
  });
  const [c] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  const tom = await account("Tom");
  const dan = await account(null);
  const [tomM, danM] = await db
    .insert(s.memberships)
    .values([
      { circleId: c.id, userId: tom.user.id, role: "admin", status: "active", relationship: "son" },
      {
        circleId: c.id,
        userId: dan.user.id,
        role: "viewer",
        status: "active",
        relationship: "nephew",
        invitedName: "Dan",
      },
    ])
    .returning();
  const [sarahM] = await db
    .select()
    .from(s.memberships)
    .where(and(eq(s.memberships.circleId, c.id), eq(s.memberships.userId, sarah.user.id)));
  const token = new URL(seniorLink).pathname.split("/").at(-1)!;
  const asSenior = async () => {
    jar.clear();
    expect(await openSeniorLink(token)).toBe(true);
  };
  return { id, circleId: c.id, sarah, tom, dan, sarahM, tomM, danM, asSenior };
}

const ask = (id: string, targetMembershipId: string) =>
  requestsRoute.POST(
    new Request("http://localhost/x", {
      method: "POST",
      body: JSON.stringify({ targetMembershipId }),
    }),
    { params: Promise.resolve({ id }) } as never,
  );
const answer = (id: string, requestId: string, decision: "remove" | "dismiss") =>
  answerRoute(
    new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ decision }) }),
    { params: Promise.resolve({ id, requestId }) } as never,
  );
const requestsFor = (targetMembershipId: string) =>
  db
    .select()
    .from(s.removalRequests)
    .where(eq(s.removalRequests.targetMembershipId, targetMembershipId));
const actions = async (id: string) =>
  (await db.select().from(s.auditLog).where(eq(s.auditLog.parentId, id))).map((a) => a.action);

describe("the senior asks, an Admin acts (decision Q3)", () => {
  it("ask → every Admin is told → Admin removes → access ends → the senior's list says so", async () => {
    const f = await circle();
    await f.asSenior();
    let page = (await whoCanSee(f.id))!;
    expect(
      page.people.map((p) => [p.name, p.relationship, p.canChange, p.lastAdmin, p.askedOn]).sort(),
    ).toEqual([
      ["Dan", "nephew", false, false, null],
      ["Sarah", null, true, false, null],
      ["Tom", "son", true, false, null],
    ]);

    const asked = await ask(f.id, f.tomM.id);
    expect(asked.status).toBe(201);
    const [request] = await requestsFor(f.tomM.id);
    expect(request).toMatchObject({ status: "pending", parentId: f.id });
    expect(await actions(f.id)).toContain("removal_request.created");
    // Sarah has phone alerts on, so a push; Tom has none, so an email. Nobody is left out.
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][1]).toMatchObject({ title: "Margaret asked to remove Tom" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      to: f.tom.user.email,
      subject: "Margaret asked to remove Tom",
      html: expect.stringContaining(">Open the family circle</a>"),
    });
    page = (await whoCanSee(f.id))!;
    expect(page.people.find((p) => p.name === "Tom")?.askedOn).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);

    // Tom still has access until an Admin acts.
    f.tom.as();
    expect(
      (
        await cardRoute(new Request("http://x/"), {
          params: Promise.resolve({ id: f.id }),
        } as never)
      ).status,
    ).toBe(200);

    f.sarah.as();
    const list = await (
      await requestsRoute.GET(new Request("http://x/"), {
        params: Promise.resolve({ id: f.id }),
      } as never)
    ).json();
    expect(list).toEqual([
      expect.objectContaining({ id: request.id, targetMembershipId: f.tomM.id }),
    ]);
    expect((await answer(f.id, request.id, "remove")).status).toBe(204);

    const [tomNow] = await db.select().from(s.memberships).where(eq(s.memberships.id, f.tomM.id));
    expect(tomNow.status).toBe("removed");
    expect((await requestsFor(f.tomM.id))[0].status).toBe("done");
    expect(await actions(f.id)).toEqual(
      expect.arrayContaining(["member.removed", "removal_request.done"]),
    );
    // Tom's open session gets nothing from this circle any more.
    f.tom.as();
    expect(
      (
        await cardRoute(new Request("http://x/"), {
          params: Promise.resolve({ id: f.id }),
        } as never)
      ).status,
    ).toBe(403);

    page = (await whoCanSee(f.id))!;
    expect(page.people.map((p) => p.name).sort()).toEqual(["Dan", "Sarah"]);
    expect(page.recentlyRemoved).toEqual(["Tom"]);
  });

  it("works through the text-code door too", async () => {
    const f = await circle();
    const [senior] = await db
      .select()
      .from(s.memberships)
      .where(and(eq(s.memberships.circleId, f.circleId), eq(s.memberships.role, "senior")));
    await db.update(s.parents).set({ phone: "+12135550177" }).where(eq(s.parents.id, f.id));
    jar.clear();
    await setSeniorCookie(
      await createSeniorSession(db, {
        membershipId: senior.id,
        door: "otp",
        doorHash: hashPhone("+12135550177"),
      }),
    );
    expect((await ask(f.id, f.danM.id)).status).toBe(201);
  });

  it("asking twice about the same person is refused; there is one request", async () => {
    const f = await circle();
    await f.asSenior();
    expect((await ask(f.id, f.danM.id)).status).toBe(201);
    const again = await ask(f.id, f.danM.id);
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("duplicate");
    expect(await requestsFor(f.danM.id)).toHaveLength(1);
  });

  it("the last Admin can't be asked about, even by a hand-made call", async () => {
    const f = await circle();
    await db
      .update(s.memberships)
      .set({ status: "removed" })
      .where(eq(s.memberships.id, f.tomM.id));
    await f.asSenior();
    expect((await whoCanSee(f.id))!.people.find((p) => p.name === "Sarah")?.lastAdmin).toBe(true);
    const refused = await ask(f.id, f.sarahM.id);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe("last_admin");
    expect(await requestsFor(f.sarahM.id)).toEqual([]);
  });

  it("only about people in the senior's own circle, from the senior's own session", async () => {
    const f = await circle();
    const other = await circle();
    await f.asSenior();
    expect((await ask(f.id, other.tomM.id)).status).toBe(404);
    expect((await ask(other.id, other.tomM.id)).status).toBe(403);
    expect((await ask(f.id, randomUUID())).status).toBe(404);
    // A family member can't make a request in the senior's name.
    f.sarah.as();
    expect((await ask(f.id, f.danM.id)).status).toBe(403);
  });

  it("a senior session can never remove or re-role anyone directly", async () => {
    const f = await circle();
    await f.asSenior();
    const del = await memberRoute.DELETE(new Request("http://x/", { method: "DELETE" }), {
      params: Promise.resolve({ memberId: f.danM.id }),
    } as never);
    expect(del.status).toBe(403);
    const patch = await memberRoute.PATCH(
      new Request("http://x/", { method: "PATCH", body: JSON.stringify({ role: "viewer" }) }),
      { params: Promise.resolve({ memberId: f.tomM.id }) } as never,
    );
    expect(patch.status).toBe(403);
    expect(
      (
        await requestsRoute.GET(new Request("http://x/"), {
          params: Promise.resolve({ id: f.id }),
        } as never)
      ).status,
    ).toBe(403);
    const [dan] = await db.select().from(s.memberships).where(eq(s.memberships.id, f.danM.id));
    expect(dan.status).toBe("active");
  });

  it("Dismiss keeps everyone, is logged, and the senior may ask again later", async () => {
    const f = await circle();
    await f.asSenior();
    await ask(f.id, f.danM.id);
    const [request] = await requestsFor(f.danM.id);
    f.sarah.as();
    expect((await answer(f.id, request.id, "dismiss")).status).toBe(204);
    expect((await requestsFor(f.danM.id))[0].status).toBe("dismissed");
    expect(await actions(f.id)).toContain("removal_request.dismissed");
    const [dan] = await db.select().from(s.memberships).where(eq(s.memberships.id, f.danM.id));
    expect(dan.status).toBe("active");
    const page = (await whoCanSee(f.id))!;
    expect(page.people.find((p) => p.name === "Dan")?.askedOn).toBeNull();
    expect(page.recentlyRemoved).toEqual([]);
    await f.asSenior();
    expect((await ask(f.id, f.danM.id)).status).toBe(201);
  });

  it("a Viewer can't see or answer the requests", async () => {
    const f = await circle();
    await f.asSenior();
    await ask(f.id, f.tomM.id);
    const [request] = await requestsFor(f.tomM.id);
    f.dan.as();
    expect(
      (
        await requestsRoute.GET(new Request("http://x/"), {
          params: Promise.resolve({ id: f.id }),
        } as never)
      ).status,
    ).toBe(403);
    expect((await answer(f.id, request.id, "remove")).status).toBe(403);
  });
});
