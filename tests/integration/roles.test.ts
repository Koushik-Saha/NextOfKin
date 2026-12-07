import { readdirSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { hashPhone } from "@/lib/auth/senior-keys";
import { createSeniorSession, requireSenior, setSeniorCookie } from "@/lib/auth/session";
import { createInvite } from "@/server/invites";
import { createShareLink } from "@/server/share-links";
import { jar } from "../support/cookie-jar";
import { upload } from "../support/uploads";
import { as, call, db, family, freshPhone, nobody, type Caller } from "./world";

// Step 21, flow 3: who may call what, for every /api/v1 route. The list of routes is read from the
// files themselves: a route (or a method) added without a line in MATRIX fails the first test.

vi.mock("next/headers", () => ({ cookies: async () => jar }));
// Texts, emails and pushes are never sent from here.
vi.mock("@/lib/twilio", async (original) => ({
  ...(await original<typeof import("@/lib/twilio")>()),
  sendSms: vi.fn(async () => {}),
}));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => {}) }));
vi.mock("@/lib/push", () => ({ sendPush: vi.fn(async () => "sent"), vapidPublicKey: () => "k" }));

type Who = "admin" | "viewer" | "outsider" | "senior" | "anon";
/** "ok": let through (any answer but 401, 403 or a 5xx). A number: exactly that refusal. */
type Access = Record<Who, "ok" | 401 | 403>;

const WHO: Who[] = ["anon", "outsider", "senior", "viewer", "admin"];
/** Admins of this parent only (every write, invite, setting and delete). */
const ADMIN: Access = { admin: "ok", viewer: 403, outsider: 403, senior: 403, anon: 401 };
/** Any member of this parent's circle: the reads. */
const MEMBER: Access = { admin: "ok", viewer: "ok", outsider: 403, senior: 403, anon: 401 };
/** Anyone signed in with an account, member or not (their own account, a new parent). */
const ACCOUNT: Access = { admin: "ok", viewer: "ok", outsider: "ok", senior: 403, anon: 401 };
/** The senior only (respond, Q7 time zone, removal request). */
const SENIOR: Access = { admin: 403, viewer: 403, outsider: 403, senior: "ok", anon: 401 };
/** No session needed: signing in, logging out, a share link (its token is the key). */
const PUBLIC: Access = { admin: "ok", viewer: "ok", outsider: "ok", senior: "ok", anon: "ok" };
/** Machine callers: the cron secret, or Twilio's signature. No session ever lets them through. */
const CRON: Access = { admin: 401, viewer: 401, outsider: 401, senior: 401, anon: 401 };
const TWILIO: Access = { admin: 403, viewer: 403, outsider: 403, senior: 403, anon: 403 };

const P = "/api/v1/parents/[id]";
const MATRIX: Record<string, Access> = {
  // Signing in and out (Spec §4 auth): public by nature.
  "POST /api/v1/auth/magic-link": PUBLIC,
  "GET /api/v1/auth/verify": PUBLIC,
  "HEAD /api/v1/auth/verify": PUBLIC,
  "POST /api/v1/auth/logout": PUBLIC,
  "POST /api/v1/auth/phone/otp/request": PUBLIC,
  "POST /api/v1/auth/phone/otp/verify": PUBLIC,
  // S05: the token is the only key (Q5).
  "GET /api/v1/share/[token]": PUBLIC,
  "POST /api/v1/jobs/checkin-sweep": CRON,
  "POST /api/v1/webhooks/twilio/sms": TWILIO,

  // The account itself, and making a new parent.
  "GET /api/v1/me": ACCOUNT,
  "PATCH /api/v1/me": ACCOUNT,
  "DELETE /api/v1/account": ACCOUNT,
  "GET /api/v1/parents": ACCOUNT,
  "POST /api/v1/parents": ACCOUNT,
  "POST /api/v1/push/subscriptions": ACCOUNT,
  "DELETE /api/v1/push/subscriptions": ACCOUNT,
  "POST /api/v1/invites/[token]/accept": ACCOUNT,

  // The senior: respond (Spec §4), their device's time zone (Q7), ask for a removal (Q3).
  "POST /api/v1/checkins/respond": SENIOR,
  "POST /api/v1/senior/timezone": SENIOR,
  [`POST ${P}/removal-requests`]: SENIOR,

  // Reads: any member, Viewers included (card, lists, documents, the printable card).
  [`GET ${P}`]: MEMBER,
  [`GET ${P}/emergency-card`]: MEMBER,
  [`GET ${P}/export.pdf`]: MEMBER,
  [`GET ${P}/medications`]: MEMBER,
  [`GET ${P}/allergies`]: MEMBER,
  [`GET ${P}/conditions`]: MEMBER,
  [`GET ${P}/doctors`]: MEMBER,
  [`GET ${P}/insurance`]: MEMBER,
  [`GET ${P}/emergency-contacts`]: MEMBER,
  [`GET ${P}/documents`]: MEMBER,
  [`GET ${P}/documents/[documentId]`]: MEMBER,
  [`GET ${P}/members`]: MEMBER,
  [`GET ${P}/checkins`]: MEMBER,
  [`GET ${P}/checkin-settings`]: MEMBER,

  // Everything else about a parent: Admins only.
  [`PATCH ${P}`]: ADMIN,
  [`DELETE ${P}`]: ADMIN,
  [`GET ${P}/export.json`]: ADMIN,
  [`GET ${P}/share-links`]: ADMIN,
  [`POST ${P}/share-links`]: ADMIN,
  [`POST ${P}/medications`]: ADMIN,
  [`PATCH ${P}/medications/[medicationId]`]: ADMIN,
  [`DELETE ${P}/medications/[medicationId]`]: ADMIN,
  [`PUT ${P}/allergies`]: ADMIN,
  [`POST ${P}/allergies`]: ADMIN,
  [`PATCH ${P}/allergies/[allergyId]`]: ADMIN,
  [`DELETE ${P}/allergies/[allergyId]`]: ADMIN,
  [`PUT ${P}/conditions`]: ADMIN,
  [`POST ${P}/conditions`]: ADMIN,
  [`PATCH ${P}/conditions/[conditionId]`]: ADMIN,
  [`DELETE ${P}/conditions/[conditionId]`]: ADMIN,
  [`PUT ${P}/doctors`]: ADMIN,
  [`POST ${P}/doctors`]: ADMIN,
  [`PATCH ${P}/doctors/[doctorId]`]: ADMIN,
  [`DELETE ${P}/doctors/[doctorId]`]: ADMIN,
  [`PUT ${P}/insurance`]: ADMIN,
  [`POST ${P}/insurance`]: ADMIN,
  [`PATCH ${P}/insurance/[insuranceId]`]: ADMIN,
  [`DELETE ${P}/insurance/[insuranceId]`]: ADMIN,
  [`PUT ${P}/emergency-contacts`]: ADMIN,
  [`POST ${P}/emergency-contacts`]: ADMIN,
  [`PATCH ${P}/emergency-contacts/[contactId]`]: ADMIN,
  [`DELETE ${P}/emergency-contacts/[contactId]`]: ADMIN,
  [`POST ${P}/documents`]: ADMIN,
  [`POST ${P}/documents/upload-url`]: ADMIN,
  [`POST ${P}/invites`]: ADMIN,
  [`PATCH ${P}/checkin-settings`]: ADMIN,
  [`POST ${P}/checkin-settings/test-alert`]: ADMIN,
  [`PUT ${P}/notification-preferences`]: ADMIN,
  [`POST ${P}/senior-link/regenerate`]: ADMIN,
  [`GET ${P}/removal-requests`]: ADMIN,
  [`PATCH ${P}/removal-requests/[requestId]`]: ADMIN,
  // Alerts: Admins acknowledge and resolve; a Viewer is never alerted (Q2, Step 13) and may not.
  [`POST ${P}/alerts/[checkinId]/acknowledge`]: ADMIN,
  [`POST ${P}/alerts/[checkinId]/resolve`]: ADMIN,
  // By the record's own id, still the Admins of its parent. A senior removes nobody (Q3).
  "DELETE /api/v1/documents/[documentId]": ADMIN,
  "PATCH /api/v1/members/[memberId]": ADMIN,
  "DELETE /api/v1/members/[memberId]": ADMIN,
  "POST /api/v1/members/[memberId]/resend": ADMIN,
  "DELETE /api/v1/share-links/[linkId]": ADMIN,
};

// ---- The routes, read from src/app/api/v1 ----

const ROOT = path.join(process.cwd(), "src/app");
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    // route.dev.ts files exist under `next dev` only; production has none.
    return entry.name === "route.ts" ? [full] : [];
  });
}
const FILES = routeFiles(path.join(ROOT, "api/v1")).map((file) => ({
  file,
  route: path.dirname(file).slice(ROOT.length).split(path.sep).join("/"),
}));

async function exportedMethods() {
  const found: { key: string; route: string; method: string; handler: unknown }[] = [];
  for (const { file, route } of FILES) {
    const mod = (await import(file)) as Record<string, unknown>;
    for (const method of METHODS) {
      if (typeof mod[method] === "function") {
        found.push({ key: `${method} ${route}`, route, method, handler: mod[method] });
      }
    }
  }
  return found;
}

// ---- One fresh family per route, with a real record behind every id ----

async function world() {
  const f = await family();
  const sarah = { id: f.sarah.user.id, email: f.sarah.user.email, displayName: "Sarah" };
  const one = async <T extends { id: string }>(rows: Promise<T[]>) => (await rows)[0].id;
  const parentId = f.id;
  const ids = {
    id: parentId,
    medicationId: await one(
      db
        .insert(s.medications)
        .values({ parentId, name: "Lisinopril", dose: "10 mg", schedule: "Morning" })
        .returning(),
    ),
    allergyId: await one(
      db.insert(s.allergies).values({ parentId, allergen: "Penicillin" }).returning(),
    ),
    conditionId: await one(
      db.insert(s.conditions).values({ parentId, name: "Hypertension" }).returning(),
    ),
    doctorId: await one(
      db
        .insert(s.doctors)
        .values({ parentId, name: "Dr. Patel", officePhone: "+12135550199" })
        .returning(),
    ),
    insuranceId: await one(
      db.insert(s.insurance).values({ parentId, planName: "Medicare" }).returning(),
    ),
    contactId: await one(
      db
        .insert(s.emergencyContacts)
        .values({
          parentId,
          name: "Ana",
          relationship: "neighbor",
          phone: "+12135550198",
          callOrder: 1,
        })
        .returning(),
    ),
    // Uploaded the way the app does it (signed link, bytes, save), as Sarah.
    documentId: await (async () => {
      as(f.sarah);
      return upload(parentId, { kind: "insurance", label: "Insurance card" });
    })(),
    checkinId: await one(
      db
        .insert(s.checkins)
        .values({
          parentId,
          localDate: "2026-12-04",
          dueAt: new Date("2026-12-04T14:00:00Z"),
          graceEndsAt: new Date("2026-12-04T16:00:00Z"),
          status: "missed",
          escalatedAt: new Date("2026-12-04T16:00:00Z"),
        })
        .returning(),
    ),
    requestId: await one(
      db
        .insert(s.removalRequests)
        .values({
          parentId,
          requestedByMembershipId: f.senior.id,
          targetMembershipId: f.tomMember.id,
        })
        .returning(),
    ),
    memberId: f.tomMember.id,
  };
  const share = await createShareLink(parentId, sarah, undefined);
  const invite = await createInvite(parentId, sarah, { role: "viewer" } as never);
  const [waiting] = await db
    .select()
    .from(s.memberships)
    .where(and(eq(s.memberships.circleId, f.circleId), eq(s.memberships.status, "invited")));
  const callers: Record<Who, Caller> = {
    admin: f.sarah,
    viewer: f.tom,
    outsider: f.paul,
    senior: f.margaret,
    anon: nobody,
  };
  /** The params a route takes, from its own [names]. */
  const paramsFor = (route: string) => {
    const params: Record<string, string> = {};
    for (const [, name] of route.matchAll(/\[(\w+)\]/g)) {
      if (name === "token") {
        params.token = route.includes("/invites/")
          ? new URL(invite.inviteUrl).pathname.split("/").at(-1)!
          : share.token;
      } else if (name === "memberId" && route.endsWith("/resend")) {
        params.memberId = waiting.id;
      } else if (name === "linkId") {
        params.linkId = share.id;
      } else {
        params[name] = ids[name as keyof typeof ids];
      }
    }
    return params;
  };
  return { f, ids, callers, paramsFor };
}

const urlOf = (route: string, params: Record<string, string>) =>
  route.replace(/\[(\w+)\]/g, (_, name: string) => params[name]);

describe("flow 3: the role matrix", () => {
  it("covers every /api/v1 route and method, and lists no route that is gone", async () => {
    const found = (await exportedMethods()).map((m) => m.key).sort();
    expect(found.length).toBeGreaterThan(50);
    const missing = found.filter((key) => !(key in MATRIX));
    const stale = Object.keys(MATRIX).filter((key) => !found.includes(key));
    expect({ missing, stale }).toEqual({ missing: [], stale: [] });
  });

  describe.each(FILES.map(({ route }) => route))("%s", (route) => {
    it("answers each caller as the matrix says", async () => {
      const methods = (await exportedMethods()).filter((m) => m.route === route);
      for (const { key, method, handler } of methods) {
        const access = MATRIX[key];
        if (!access) continue; // reported by the coverage test above
        // A fresh family for each method: an Admin's DELETE must not change the next method's world.
        const w = await world();
        const params = w.paramsFor(route);
        const results: Record<string, number> = {};
        // Least to most powerful, so an allowed write comes last.
        for (const who of WHO) {
          as(w.callers[who]);
          const response = await call(handler, method, urlOf(route, params), params, {});
          results[who] = response.status;
        }
        jar.clear();
        const wrong = WHO.filter((who) => {
          const want = access[who];
          const got = results[who];
          return want === "ok" ? got === 401 || got === 403 || got >= 500 : got !== want;
        });
        expect(
          wrong.map((who) => `${key} as ${who}: got ${results[who]}, want ${access[who]}`),
        ).toEqual([]);
      }
    });
  });

  it("Step 24: a text-code senior session (the other door) is turned away by every child route too", async () => {
    const w = await world();
    // A session exactly as a right code opens one: tied to the parent's own phone number.
    const phone = freshPhone();
    await db.update(s.parents).set({ phone }).where(eq(s.parents.id, w.f.id));
    jar.clear();
    await setSeniorCookie(
      await createSeniorSession(db, {
        membershipId: w.f.senior.id,
        door: "otp",
        doorHash: hashPhone(phone),
      }),
    );
    const byCode: Caller = { cookies: { ...jar.values } };
    expect(await requireSenior({ door: "otp" })).toMatchObject({ parentId: w.f.id, door: "otp" });
    const wrong: string[] = [];
    for (const { key, route, method, handler } of await exportedMethods()) {
      // The child routes: those the link-door senior is refused by in the matrix.
      if (MATRIX[key]?.senior !== 403) continue;
      const params = w.paramsFor(route);
      as(byCode);
      const response = await call(handler, method, urlOf(route, params), params, {});
      if (response.status !== 403) wrong.push(`${key}: got ${response.status}`);
    }
    jar.clear();
    expect(wrong).toEqual([]);
  });

  it("a senior cannot remove anyone, even by asking the members route directly (Q3)", async () => {
    const w = await world();
    const { DELETE } = await import("@/app/api/v1/members/[memberId]/route");
    as(w.f.margaret);
    const response = await call(DELETE, "DELETE", `/api/v1/members/${w.ids.memberId}`, {
      memberId: w.ids.memberId,
    });
    expect(response.status).toBe(403);
    const [tom] = await db.select().from(s.memberships).where(eq(s.memberships.id, w.ids.memberId));
    expect(tom.status).toBe("active");
  });

  it("a senior's removal request is for their own circle only", async () => {
    const ours = await world();
    const theirs = await world();
    const { POST } = await import("@/app/api/v1/parents/[id]/removal-requests/route");
    as(theirs.f.margaret);
    const response = await call(
      POST,
      "POST",
      `/api/v1/parents/${ours.f.id}/removal-requests`,
      { id: ours.f.id },
      {
        targetMembershipId: ours.ids.memberId,
      },
    );
    expect(response.status).toBe(403);
  });
});

/** Everything stored for one family, to prove a call left it exactly as it was. */
async function snapshot(parentId: string, circleId: string) {
  const byParent = [
    s.medications,
    s.allergies,
    s.conditions,
    s.doctors,
    s.insurance,
    s.emergencyContacts,
    s.documents,
    s.checkins,
    s.removalRequests,
    s.shareLinks,
  ] as const;
  const rows = [];
  for (const t of byParent) {
    rows.push(await db.select().from(t).where(eq(t.parentId, parentId)));
  }
  rows.push(await db.select().from(s.memberships).where(eq(s.memberships.circleId, circleId)));
  return JSON.stringify(rows);
}

/** A body each row route accepts, so a refusal can only come from the ownership check. */
const ROW_BODIES: Record<string, object> = {
  "PATCH /api/v1/parents/[id]/medications/[medicationId]": { dose: "20 mg" },
  "PATCH /api/v1/parents/[id]/allergies/[allergyId]": { reaction: "Hives" },
  "PATCH /api/v1/parents/[id]/conditions/[conditionId]": { name: "Asthma" },
  "PATCH /api/v1/parents/[id]/doctors/[doctorId]": { specialty: "Cardiology" },
  "PATCH /api/v1/parents/[id]/insurance/[insuranceId]": { planName: "Medicaid" },
  "PATCH /api/v1/parents/[id]/emergency-contacts/[contactId]": { name: "Ann" },
  "PATCH /api/v1/parents/[id]/removal-requests/[requestId]": { decision: "dismiss" },
  "POST /api/v1/parents/[id]/alerts/[checkinId]/resolve": { resolution: "false_alarm" },
  "PATCH /api/v1/members/[memberId]": { role: "admin" },
};

describe("Step 24: one family's Admin never reaches another family's rows", () => {
  /** Routes that name a row by its own id (not only the parent's). */
  const ROW_ROUTES = FILES.map(({ route }) => route).filter((route) =>
    [...route.matchAll(/\[(\w+)\]/g)].some(([, name]) => name !== "id" && name !== "token"),
  );

  it("finds the row routes", () => {
    expect(ROW_ROUTES.length).toBeGreaterThanOrEqual(14);
  });

  describe.each(ROW_ROUTES)("%s", (route) => {
    it("refuses the other family's row with our parent id, and changes nothing there", async () => {
      const methods = (await exportedMethods()).filter((m) => m.route === route);
      for (const { key, method, handler } of methods) {
        const ours = await world();
        const theirs = await world();
        const body = ROW_BODIES[key] ?? {};
        // Our own parent id (when the route has one), their row.
        const foreign = { ...theirs.paramsFor(route), id: ours.f.id };
        if (!route.includes("[id]")) delete (foreign as Record<string, string>).id;
        const before = await snapshot(theirs.f.id, theirs.f.circleId);
        as(ours.callers.admin);
        const refused = await call(handler, method, urlOf(route, foreign), foreign, body);
        expect([key, refused.status]).toSatisfy(
          ([, status]: [string, number]) => status === 403 || status === 404,
        );
        expect(await snapshot(theirs.f.id, theirs.f.circleId), key).toBe(before);

        // The same call on our own row works, so the body was fine and the row check refused it.
        const own = ours.paramsFor(route);
        const allowed = await call(handler, method, urlOf(route, own), own, body);
        expect([key, allowed.status]).toSatisfy(([, status]: [string, number]) => status < 400);
        jar.clear();
      }
    });
  });
});
