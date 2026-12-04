import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { PATCH as patchParent } from "@/app/api/v1/parents/[id]/route";
import { GET as cardRoute } from "@/app/api/v1/parents/[id]/emergency-card/route";
import { POST as inviteRoute } from "@/app/api/v1/parents/[id]/invites/route";
import { GET as membersRoute } from "@/app/api/v1/parents/[id]/members/route";
import { PATCH as requestRoute } from "@/app/api/v1/parents/[id]/removal-requests/[requestId]/route";
import { POST as regenerateRoute } from "@/app/api/v1/parents/[id]/senior-link/regenerate/route";
import { POST as acceptRoute } from "@/app/api/v1/invites/[token]/accept/route";
import * as memberRoute from "@/app/api/v1/members/[memberId]/route";
import { POST as resendRoute } from "@/app/api/v1/members/[memberId]/resend/route";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { maskEmail, readInvite } from "@/server/invites";
import { readSeniorLink } from "@/server/senior";
import { jar } from "../support/cookie-jar";

vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const DAY = 86_400_000;

beforeEach(() => jar.clear());

const req = (method: string, body?: unknown) =>
  new Request("http://localhost/x", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });
type Handler = (request: Request, context: ReturnType<typeof ctx>) => Promise<Response>;
const call = (handler: unknown, method: string, params: object, body?: unknown) =>
  (handler as Handler)(req(method, body), ctx(params));

/** A person with an account; returns a way to act as them. */
async function person(displayName: string) {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${displayName.toLowerCase()}-${randomUUID()}@example.com`, displayName })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  const cookie = jar.value;
  return { user, as: () => void (jar.value = cookie) };
}

/** Sarah creates Margaret's circle. */
async function circle() {
  const sarah = await person("Sarah");
  const response = await createRoute(
    req("POST", {
      fullName: "Margaret Ellis",
      dateOfBirth: "1948-03-04",
      primaryLanguage: "English",
    }),
  );
  expect(response.status).toBe(201);
  const { id, seniorLink } = (await response.json()) as { id: string; seniorLink: string };
  return { id, sarah, seniorLink };
}

async function invite(id: string, role: "admin" | "viewer", name = "Tom") {
  const response = await call(inviteRoute, "POST", { id }, { role, name });
  expect(response.status).toBe(201);
  const { inviteUrl } = (await response.json()) as { inviteUrl: string };
  return new URL(inviteUrl).pathname.split("/").at(-1)!;
}
const accept = (token: string) => call(acceptRoute, "POST", { token });
const membershipOf = async (id: string, userId: string) => {
  const [circleRow] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  const [row] = await db
    .select()
    .from(s.memberships)
    .where(and(eq(s.memberships.circleId, circleRow.id), eq(s.memberships.userId, userId)));
  return row;
};
/** The waiting invite with this name, in this circle only. */
const pendingOf = async (id: string, name: string) => {
  const [circleRow] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  const [row] = await db
    .select()
    .from(s.memberships)
    .where(and(eq(s.memberships.circleId, circleRow.id), eq(s.memberships.invitedName, name)));
  return row;
};
const seniorOf = async (id: string) => {
  const [circleRow] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  const [row] = await db
    .select()
    .from(s.memberships)
    .where(and(eq(s.memberships.circleId, circleRow.id), eq(s.memberships.role, "senior")));
  return row;
};

/** Sarah's circle with Tom accepted in the given role. */
async function withTom(role: "admin" | "viewer") {
  const family = await circle();
  const token = await invite(family.id, role);
  const tom = await person("Tom");
  expect((await accept(token)).status).toBe(200);
  const membership = await membershipOf(family.id, tom.user.id);
  return { ...family, tom, tomMembership: membership.id, token };
}

describe("invite, then accept", () => {
  it.each(["viewer", "admin"] as const)("gives exactly the invited role: %s", async (role) => {
    const { id, sarah, tom, tomMembership } = await withTom(role);
    const [row] = await db.select().from(s.memberships).where(eq(s.memberships.id, tomMembership));
    expect(row).toMatchObject({ role, status: "active", invitedByUserId: sarah.user.id });
    expect(row.consentAt).toBeInstanceOf(Date);
    expect(Date.now() - row.consentAt!.getTime()).toBeLessThan(60_000);

    tom.as();
    expect((await call(cardRoute, "GET", { id })).status).toBe(200);
    const write = await call(patchParent, "PATCH", { id }, { notes: "x" });
    expect(write.status).toBe(role === "admin" ? 200 : 403);
    const accepted = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, id), eq(s.auditLog.action, "invite.accepted")));
    expect(accepted).toHaveLength(1);
  });

  it("the accept screen reads each state", async () => {
    const { id } = await circle();
    const token = await invite(id, "viewer");
    expect(await readInvite(token, null)).toEqual({
      state: "open",
      role: "viewer",
      parentName: "Margaret Ellis",
      inviterName: "Sarah",
      alreadyMember: false,
    });
    const tom = await person("Tom");
    await accept(token);
    expect(await readInvite(token, tom.user)).toMatchObject({ state: "accepted", byYou: true });

    const ana = await person("Ana");
    const other = await readInvite(token, ana.user);
    expect(other).toMatchObject({ state: "accepted", byYou: false });
    expect(other.state === "accepted" && other.acceptedBy).toBe(maskEmail(tom.user.email));
    expect(maskEmail("tom@example.com")).toBe("t•••@example.com");
    expect(await readInvite("not-a-real-token", ana.user)).toEqual({ state: "invalid" });
  });

  it("a used link can't be accepted by someone else; the same person again is fine", async () => {
    const { token, tom } = await withTom("viewer");
    await person("Ana");
    const again = await accept(token);
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("accepted");
    tom.as();
    expect((await accept(token)).status).toBe(200);
  });

  it("someone already in the circle is told so, and nothing changes", async () => {
    const { id, sarah } = await circle();
    const token = await invite(id, "admin");
    sarah.as();
    const response = await accept(token);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("member");
    expect((await readInvite(token, sarah.user)).state).toBe("open");
  });

  it("an expired link says so, and names whom to ask", async () => {
    const { id } = await circle();
    const token = await invite(id, "viewer");
    await db
      .update(s.memberships)
      .set({ inviteExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(s.memberships.id, (await pendingOf(id, "Tom")).id));
    await person("Tom");
    expect((await accept(token)).status).toBe(410);
    expect(await readInvite(token, null)).toEqual({
      state: "ended",
      why: "expired",
      parentName: "Margaret Ellis",
      askName: "Sarah",
    });
  });

  it("signed out cannot accept", async () => {
    const { id } = await circle();
    const token = await invite(id, "viewer");
    jar.clear();
    expect((await accept(token)).status).toBe(401);
  });

  it("someone removed earlier can be invited again", async () => {
    const { id, sarah, tom, tomMembership } = await withTom("viewer");
    sarah.as();
    expect((await call(memberRoute.DELETE, "DELETE", { memberId: tomMembership })).status).toBe(
      204,
    );
    const token = await invite(id, "admin");
    tom.as();
    expect((await accept(token)).status).toBe(200);
    expect((await membershipOf(id, tom.user.id)).role).toBe("admin");
  });
});

describe("resend and revoke", () => {
  it("resending gives a new link and the old one stops working", async () => {
    const { id, sarah } = await circle();
    const old = await invite(id, "viewer");
    const pending = await pendingOf(id, "Tom");
    const resent = await call(resendRoute, "POST", { memberId: pending.id });
    expect(resent.status).toBe(201);
    const fresh = new URL(((await resent.json()) as { inviteUrl: string }).inviteUrl).pathname
      .split("/")
      .at(-1)!;
    expect(fresh).not.toBe(old);

    const tom = await person("Tom");
    expect((await accept(old)).status).toBe(404);
    expect(await readInvite(old, tom.user)).toEqual({ state: "invalid" });
    expect((await accept(fresh)).status).toBe(200);
    sarah.as();
    expect((await call(resendRoute, "POST", { memberId: pending.id })).status).toBe(404);
  });

  it("revoking stops the link for good, and says whom to ask", async () => {
    const { id } = await circle();
    const token = await invite(id, "viewer");
    const pending = await pendingOf(id, "Tom");
    expect((await call(memberRoute.DELETE, "DELETE", { memberId: pending.id })).status).toBe(204);
    await person("Tom");
    expect((await accept(token)).status).toBe(410);
    expect(await readInvite(token, null)).toMatchObject({
      state: "ended",
      why: "revoked",
      askName: "Sarah",
    });
  });
});

describe("a role change or removal takes effect on the very next request", () => {
  it("an Admin made Viewer can still look, but their next change is refused", async () => {
    const { id, sarah, tom, tomMembership } = await withTom("admin");
    tom.as();
    expect((await call(patchParent, "PATCH", { id }, { notes: "before" })).status).toBe(200);

    sarah.as();
    const changed = await call(
      memberRoute.PATCH,
      "PATCH",
      { memberId: tomMembership },
      {
        role: "viewer",
      },
    );
    expect(changed.status).toBe(204);

    tom.as(); // the same session as before
    expect((await call(patchParent, "PATCH", { id }, { notes: "after" })).status).toBe(403);
    expect((await call(cardRoute, "GET", { id })).status).toBe(200);
  });

  it("a removed member's open session gets nothing from this circle any more", async () => {
    const { id, sarah, tom, tomMembership } = await withTom("viewer");
    tom.as();
    expect((await call(cardRoute, "GET", { id })).status).toBe(200);
    sarah.as();
    expect((await call(memberRoute.DELETE, "DELETE", { memberId: tomMembership })).status).toBe(
      204,
    );
    tom.as();
    expect((await call(cardRoute, "GET", { id })).status).toBe(403);
    expect((await call(membersRoute, "GET", { id })).status).toBe(403);
  });

  it("the circle always keeps an Admin: the last one can't step down or leave", async () => {
    const { id, sarah } = await circle();
    const mine = await membershipOf(id, sarah.user.id);
    const demote = await call(
      memberRoute.PATCH,
      "PATCH",
      { memberId: mine.id },
      { role: "viewer" },
    );
    expect(demote.status).toBe(409);
    expect((await demote.json()).message).toBe(
      "Every circle needs at least one Admin. Make someone else an Admin first.",
    );
    expect((await call(memberRoute.DELETE, "DELETE", { memberId: mine.id })).status).toBe(409);

    const token = await invite(id, "admin");
    await person("Tom");
    await accept(token);
    sarah.as();
    expect((await call(memberRoute.DELETE, "DELETE", { memberId: mine.id })).status).toBe(204);
  });

  it("the senior is never removed or re-roled here", async () => {
    const { id } = await circle();
    const senior = await seniorOf(id);
    for (const response of [
      await call(memberRoute.PATCH, "PATCH", { memberId: senior.id }, { role: "viewer" }),
      await call(memberRoute.DELETE, "DELETE", { memberId: senior.id }),
    ]) {
      expect(response.status).toBe(409);
      expect((await response.json()).error).toBe("senior");
    }
    expect((await seniorOf(id)).status).toBe("active");
  });
});

describe("who may change the circle", () => {
  it("a Viewer sees the circle but cannot invite, change, remove, resend or regenerate", async () => {
    const { id, sarah, tom } = await withTom("viewer");
    sarah.as();
    await invite(id, "viewer", "Ana");
    const pending = await pendingOf(id, "Ana");
    const sarahs = await membershipOf(id, sarah.user.id);

    tom.as();
    const list = await call(membersRoute, "GET", { id });
    expect(list.status).toBe(200);
    expect((await list.json()).people.map((p: { name: string }) => p.name)).toEqual([
      "Sarah",
      "Tom",
    ]);
    const writes: [string, Promise<Response>][] = [
      ["invite", call(inviteRoute, "POST", { id }, { role: "admin" })],
      ["role", call(memberRoute.PATCH, "PATCH", { memberId: sarahs.id }, { role: "viewer" })],
      ["remove", call(memberRoute.DELETE, "DELETE", { memberId: sarahs.id })],
      ["revoke", call(memberRoute.DELETE, "DELETE", { memberId: pending.id })],
      ["resend", call(resendRoute, "POST", { memberId: pending.id })],
      ["senior link", call(regenerateRoute, "POST", { id })],
      [
        "request",
        call(requestRoute, "PATCH", { id, requestId: randomUUID() }, { decision: "dismiss" }),
      ],
    ];
    for (const [what, write] of writes) expect((await write).status, what).toBe(403);
    expect((await membershipOf(id, sarah.user.id)).role).toBe("admin");
  });

  it("a stranger gets 403, and an unknown member id is 404", async () => {
    const { id } = await circle();
    await person("Eve");
    expect((await call(membersRoute, "GET", { id })).status).toBe(403);
    expect((await call(memberRoute.DELETE, "DELETE", { memberId: randomUUID() })).status).toBe(404);
    expect((await call(memberRoute.DELETE, "DELETE", { memberId: "nope" })).status).toBe(404);
  });
});

describe("the senior's link", () => {
  it("regenerating gives a new link and the old one dies", async () => {
    const { id, seniorLink } = await circle();
    const old = new URL(seniorLink).pathname.split("/").at(-1)!;
    expect(await readSeniorLink(old)).toEqual({ alive: true });
    const response = await call(regenerateRoute, "POST", { id });
    expect(response.status).toBe(201);
    const fresh = new URL(((await response.json()) as { seniorLink: string }).seniorLink).pathname
      .split("/")
      .at(-1)!;
    expect((await readSeniorLink(old)).alive).toBe(false);
    expect(await readSeniorLink(fresh)).toEqual({ alive: true });
  });
});

describe("the senior's removal requests (decision Q3)", () => {
  async function requested() {
    const family = await withTom("viewer");
    const senior = await seniorOf(family.id);
    const [request] = await db
      .insert(s.removalRequests)
      .values({
        parentId: family.id,
        requestedByMembershipId: senior.id,
        targetMembershipId: family.tomMembership,
      })
      .returning();
    family.sarah.as();
    return { ...family, requestId: request.id };
  }

  it("shows on the circle for Admins, and Remove does what was asked", async () => {
    const { id, requestId, tom, tomMembership } = await requested();
    const list = await (await call(membersRoute, "GET", { id })).json();
    expect(list.removalRequests).toEqual([
      { id: requestId, targetId: tomMembership, targetName: "Tom" },
    ]);
    expect(list.senior).toEqual({ id: (await seniorOf(id)).id, name: "Margaret Ellis" });

    const response = await call(requestRoute, "PATCH", { id, requestId }, { decision: "remove" });
    expect(response.status).toBe(204);
    const [request] = await db
      .select()
      .from(s.removalRequests)
      .where(eq(s.removalRequests.id, requestId));
    expect(request.status).toBe("done");
    tom.as();
    expect((await call(cardRoute, "GET", { id })).status).toBe(403);
  });

  it("Dismiss leaves everyone in place, and an answered request can't be answered again", async () => {
    const { id, requestId, tom } = await requested();
    expect(
      (await call(requestRoute, "PATCH", { id, requestId }, { decision: "dismiss" })).status,
    ).toBe(204);
    expect(
      (await call(requestRoute, "PATCH", { id, requestId }, { decision: "remove" })).status,
    ).toBe(409);
    tom.as();
    expect((await call(cardRoute, "GET", { id })).status).toBe(200);
  });

  it("removing someone by hand also closes the request about them", async () => {
    const { requestId, tomMembership } = await requested();
    await call(memberRoute.DELETE, "DELETE", { memberId: tomMembership });
    const [request] = await db
      .select()
      .from(s.removalRequests)
      .where(eq(s.removalRequests.id, requestId));
    expect(request.status).toBe("done");
  });
});

describe("invites expire", () => {
  it("after 7 days", async () => {
    const { id } = await circle();
    await invite(id, "viewer");
    const pending = await pendingOf(id, "Tom");
    const left = pending.inviteExpiresAt!.getTime() - Date.now();
    expect(left).toBeGreaterThan(6.99 * DAY);
    expect(left).toBeLessThanOrEqual(7 * DAY);
  });
});
