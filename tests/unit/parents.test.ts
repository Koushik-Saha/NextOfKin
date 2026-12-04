import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listRoute, POST as createRoute } from "@/app/api/v1/parents/route";
import { GET as getRoute, PATCH as patchRoute } from "@/app/api/v1/parents/[id]/route";
import { PUT as putAllergies } from "@/app/api/v1/parents/[id]/allergies/route";
import { PUT as putConditions } from "@/app/api/v1/parents/[id]/conditions/route";
import { PUT as putDoctors } from "@/app/api/v1/parents/[id]/doctors/route";
import { POST as startUploadRoute } from "@/app/api/v1/parents/[id]/documents/route";
import { PUT as putContacts } from "@/app/api/v1/parents/[id]/emergency-contacts/route";
import { PUT as putInsurance } from "@/app/api/v1/parents/[id]/insurance/route";
import { POST as inviteRoute } from "@/app/api/v1/parents/[id]/invites/route";
import { POST as addMedRoute } from "@/app/api/v1/parents/[id]/medications/route";
import { PATCH as stopMedRoute } from "@/app/api/v1/parents/[id]/medications/[medicationId]/route";
import { POST as seniorLinkRoute } from "@/app/api/v1/parents/[id]/senior-link/route";
import { PUT as devStoragePut } from "@/app/api/dev/storage/[...key]/route.dev";
import * as s from "@/db/schema";
import { createSession, getSeniorSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { ageOn, dobWarning, profileSchema } from "@/lib/validation/parent";
import { freshness } from "@/server/card";
import { todayStatus } from "@/server/checkin-status";
import { openSeniorLink } from "@/server/senior";
import { jar } from "../support/cookie-jar";

vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const DAY = 86_400_000;
const PROFILE = {
  fullName: "Margaret Ellis",
  dateOfBirth: "1948-03-04",
  primaryLanguage: "English",
};

beforeEach(() => jar.clear());

const json = (method: string, body?: unknown) =>
  new Request("http://localhost/x", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = <P extends Record<string, string | string[]>>(params: P) => ({
  params: Promise.resolve(params),
});
const read = async (response: Response) => [
  response.status,
  response.status === 204 ? null : await response.json(),
];

async function signIn() {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName: "Sarah" })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  return user;
}

async function create(profile: object = PROFILE) {
  const response = await createRoute(json("POST", profile));
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; seniorLink: string };
}

const row = async (_table: typeof s.parents, id: string) =>
  (await db.select().from(s.parents).where(eq(s.parents.id, id)))[0];
const byId = async <T extends typeof s.conditions | typeof s.medications>(table: T, id: string) =>
  (
    await db
      .select()
      .from(table as typeof s.conditions)
      .where(eq((table as typeof s.conditions).id, id))
  )[0] as unknown as T["$inferSelect"];

describe("POST /api/v1/parents", () => {
  it("creates the parent, one circle, the creator as Admin, and the senior with a link", async () => {
    const user = await signIn();
    const { id } = await create();
    const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
    const members = await db
      .select()
      .from(s.memberships)
      .where(eq(s.memberships.circleId, circle.id));
    expect(
      members
        .map(({ role, status, userId }) => ({ role, status, userId }))
        .sort((a, b) => a.role.localeCompare(b.role)),
    ).toEqual([
      { role: "admin", status: "active", userId: user.id },
      { role: "senior", status: "active", userId: null },
    ]);
    expect(members.find((m) => m.role === "senior")!.linkTokenHash).toBeTruthy();
    expect(members.find((m) => m.role === "admin")).toMatchObject({
      notifyPush: true,
      notifySms: true,
      notifyEmail: true,
    });
    expect(await row(s.parents, id)).toMatchObject({
      ...PROFILE,
      dnrStatus: "unknown",
      graceMinutes: 120,
      cardUpdatedByUserId: user.id,
    });
  });

  it("returns the senior’s link once: it opens the senior door, and nothing shows it again", async () => {
    await signIn();
    const { id, seniorLink } = await create();
    const token = new URL(seniorLink).pathname.split("/").at(-1)!;
    expect(seniorLink).toBe(`http://localhost:3000/senior/t/${token}`);

    const later = JSON.stringify([
      await (await getRoute(json("GET"), ctx({ id }))).json(),
      await (await listRoute()).json(),
    ]);
    expect(later).not.toContain(token);
    const [senior] = await db
      .select()
      .from(s.memberships)
      .innerJoin(s.circles, eq(s.circles.id, s.memberships.circleId))
      .where(and(eq(s.memberships.role, "senior"), eq(s.circles.parentId, id)));
    expect(later).not.toContain(senior.memberships.linkTokenHash!);

    expect(await openSeniorLink(token)).toBe(true);
    expect((await getSeniorSession())?.parentId).toBe(id);
  });

  it("a second parent gets their own circle, and both are listed plainly, oldest first", async () => {
    await signIn();
    const first = await create();
    const second = await create({ ...PROFILE, fullName: "Robert Ellis" });
    const circles = await db.select().from(s.circles);
    expect(circles.filter((c) => [first.id, second.id].includes(c.parentId))).toHaveLength(2);
    const { parents } = await (await listRoute()).json();
    expect(parents.map((p: { fullName: string }) => p.fullName)).toEqual([
      "Margaret Ellis",
      "Robert Ellis",
    ]);
  });

  it("explains each problem next to its field, and creates nothing", async () => {
    await signIn();
    const before = (await db.select().from(s.parents)).length;
    const [status, body] = await read(
      await createRoute(
        json("POST", { fullName: " ", dateOfBirth: "1948-02-30", primaryLanguage: "x".repeat(41) }),
      ),
    );
    expect(status).toBe(422);
    expect(body.fields).toEqual({
      fullName: "Please add your parent’s full name.",
      dateOfBirth: "Please add their date of birth, like March 4, 1948.",
      primaryLanguage: "Please keep this under 40 characters.",
    });
    expect(await db.select().from(s.parents)).toHaveLength(before);
  });

  it("is refused when signed out", async () => {
    expect((await createRoute(json("POST", PROFILE))).status).toBe(401);
  });
});

describe("who may read and change a parent", () => {
  async function family() {
    const owner = await signIn();
    const { id } = await create();
    const ownerCookie = jar.value;
    const viewer = await signIn();
    const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
    await db
      .insert(s.memberships)
      .values({ circleId: circle.id, userId: viewer.id, role: "viewer", status: "active" });
    const viewerCookie = jar.value;
    await signIn();
    return {
      id,
      owner,
      as: (cookie: string | undefined) => (jar.value = cookie),
      ownerCookie,
      viewerCookie,
      strangerCookie: jar.value,
    };
  }

  it("a viewer can read but not change; a stranger can do neither", async () => {
    const f = await family();
    f.as(f.viewerCookie);
    const { id } = f;
    const writes: [string, () => Promise<Response>][] = [
      ["profile", () => patchRoute(json("PATCH", { notes: "x" }), ctx({ id }))],
      ["conditions", () => putConditions(json("PUT", [{ name: "A" }]), ctx({ id }))],
      ["allergies", () => putAllergies(json("PUT", [{ allergen: "A" }]), ctx({ id }))],
      [
        "doctors",
        () => putDoctors(json("PUT", [{ name: "Dr. A", officePhone: "2135550173" }]), ctx({ id })),
      ],
      [
        "contacts",
        () =>
          putContacts(
            json("PUT", [
              { name: "A", relationship: "son", phone: "2135550119", notifyOnMiss: true },
            ]),
            ctx({ id }),
          ),
      ],
      ["insurance", () => putInsurance(json("PUT", null), ctx({ id }))],
      [
        "add medication",
        () => addMedRoute(json("POST", { name: "A", dose: "1", schedule: "Morning" }), ctx({ id })),
      ],
      [
        "stop medication",
        () =>
          stopMedRoute(json("PATCH", { active: false }), ctx({ id, medicationId: randomUUID() })),
      ],
      [
        "upload",
        () =>
          startUploadRoute(
            json("POST", { kind: "photo", title: "P", contentType: "image/png", sizeBytes: 3 }),
            ctx({ id }),
          ),
      ],
      ["invite", () => inviteRoute(json("POST", { name: "Ana", role: "admin" }), ctx({ id }))],
      ["senior link", () => seniorLinkRoute(json("POST"), ctx({ id }))],
    ];
    for (const [what, call] of writes) expect((await call()).status, what).toBe(403);
    expect((await getRoute(json("GET"), ctx({ id: f.id }))).status).toBe(200);
    expect((await patchRoute(json("PATCH", { notes: "x" }), ctx({ id: f.id }))).status).toBe(403);
    expect((await putConditions(json("PUT", []), ctx({ id: f.id }))).status).toBe(403);
    expect(
      (await inviteRoute(json("POST", { name: "Ana", role: "admin" }), ctx({ id: f.id }))).status,
    ).toBe(403);
    expect((await seniorLinkRoute(json("POST"), ctx({ id: f.id }))).status).toBe(403);
    f.as(f.strangerCookie);
    expect((await getRoute(json("GET"), ctx({ id: f.id }))).status).toBe(403);
    expect(
      (
        await addMedRoute(
          json("POST", { name: "A", dose: "1", schedule: "Morning" }),
          ctx({ id: f.id }),
        )
      ).status,
    ).toBe(403);
    expect((await row(s.parents, f.id)).notes).toBeNull();
  });

  it("one family’s row ids cannot be used to reach into another family", async () => {
    await signIn();
    const theirs = await create();
    await putConditions(json("PUT", [{ name: "Diabetes" }]), ctx({ id: theirs.id }));
    const [foreign] = await db
      .select()
      .from(s.conditions)
      .where(eq(s.conditions.parentId, theirs.id));
    await signIn();
    const mine = await create();
    expect(
      (
        await putConditions(
          json("PUT", [{ id: foreign.id, name: "Changed" }]),
          ctx({ id: mine.id }),
        )
      ).status,
    ).toBe(422);
    expect(await byId(s.conditions, foreign.id)).toMatchObject({
      name: "Diabetes",
    });
  });

  it("a medication cannot name another family’s doctor, and stopping another family’s medication does nothing", async () => {
    await signIn();
    const theirs = await create();
    await putDoctors(
      json("PUT", [{ name: "Dr. Patel", officePhone: "2135550173" }]),
      ctx({ id: theirs.id }),
    );
    const [doctor] = await db.select().from(s.doctors).where(eq(s.doctors.parentId, theirs.id));
    const { id: medId } = await (
      await addMedRoute(
        json("POST", { name: "Warfarin", dose: "5 mg", schedule: "Night" }),
        ctx({ id: theirs.id }),
      )
    ).json();
    await signIn();
    const mine = await create();
    const [status, body] = await read(
      await addMedRoute(
        json("POST", { name: "A", dose: "1", schedule: "Morning", doctorId: doctor.id }),
        ctx({ id: mine.id }),
      ),
    );
    expect([status, body.fields]).toEqual([
      422,
      { doctorId: "Please choose one of your parent’s doctors." },
    ]);
    expect(
      (
        await stopMedRoute(
          json("PATCH", { active: false }),
          ctx({ id: mine.id, medicationId: medId }),
        )
      ).status,
    ).toBe(404);
    expect(await byId(s.medications, medId)).toMatchObject({
      active: true,
    });
  });
});

describe("each wizard step writes exactly its columns", () => {
  it("step 1, profile", async () => {
    const user = await signIn();
    const { id } = await create();
    const response = await patchRoute(
      json("PATCH", {
        fullName: "  Margaret Ann Ellis ",
        homeAddress: "412 Palm Terrace",
        bloodType: "O+",
        notes: "Wears hearing aids.",
      }),
      ctx({ id }),
    );
    expect(response.status).toBe(200);
    expect(await row(s.parents, id)).toMatchObject({
      fullName: "Margaret Ann Ellis",
      homeAddress: "412 Palm Terrace",
      bloodType: "O+",
      notes: "Wears hearing aids.",
      cardUpdatedByUserId: user.id,
    });
  });

  it("step 2, conditions, allergies and the card facts on the parent", async () => {
    await signIn();
    const { id } = await create();
    expect(
      (
        await putConditions(
          json("PUT", [{ name: "High blood pressure" }, { name: "Type 2 diabetes" }]),
          ctx({ id }),
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await putAllergies(
          json("PUT", [
            { allergen: "Penicillin", severity: "severe", reaction: "Trouble breathing" },
            { allergen: "Latex" },
          ]),
          ctx({ id }),
        )
      ).status,
    ).toBe(204);
    const card = {
      dnrStatus: "yes",
      proxyName: "Sarah Ellis",
      proxyPhone: "(213) 555-0119",
      pharmacyName: "CVS",
      pharmacyPhone: "213.555.0126",
      preferredHospital: "Good Samaritan Hospital",
    };
    expect((await patchRoute(json("PATCH", card), ctx({ id }))).status).toBe(200);

    expect(
      (await db.select().from(s.conditions).where(eq(s.conditions.parentId, id)))
        .map((c) => c.name)
        .sort(),
    ).toEqual(["High blood pressure", "Type 2 diabetes"]);
    const allergies = await db.select().from(s.allergies).where(eq(s.allergies.parentId, id));
    expect(
      allergies
        .map(({ allergen, severity, reaction }) => ({ allergen, severity, reaction }))
        .sort((a, b) => a.allergen.localeCompare(b.allergen)),
    ).toEqual([
      { allergen: "Latex", severity: "unknown", reaction: null },
      { allergen: "Penicillin", severity: "severe", reaction: "Trouble breathing" },
    ]);
    expect(await row(s.parents, id)).toMatchObject({
      ...card,
      proxyPhone: "+12135550119",
      pharmacyPhone: "+12135550126",
    });
  });

  it("step 2, saving a list again changes, adds and removes rows by id", async () => {
    await signIn();
    const { id } = await create();
    await putConditions(json("PUT", [{ name: "A" }, { name: "B" }]), ctx({ id }));
    const [a, b] = (await db.select().from(s.conditions).where(eq(s.conditions.parentId, id))).sort(
      (x, y) => x.name.localeCompare(y.name),
    );
    await putConditions(json("PUT", [{ id: a.id, name: "A2" }, { name: "C" }]), ctx({ id }));
    const now = await db.select().from(s.conditions).where(eq(s.conditions.parentId, id));
    expect(now.map((c) => c.name).sort()).toEqual(["A2", "C"]);
    expect(now.find((c) => c.name === "A2")!.id).toBe(a.id);
    expect(now.some((c) => c.id === b.id)).toBe(false);
  });

  it("step 2, a list of only new rows replaces the old ones, and an empty list clears it", async () => {
    await signIn();
    const { id } = await create();
    await putConditions(json("PUT", [{ name: "A" }, { name: "B" }]), ctx({ id }));
    await putConditions(json("PUT", [{ name: "C" }]), ctx({ id }));
    expect(
      (await db.select().from(s.conditions).where(eq(s.conditions.parentId, id))).map(
        (c) => c.name,
      ),
    ).toEqual(["C"]);
    await putConditions(json("PUT", []), ctx({ id }));
    expect(await db.select().from(s.conditions).where(eq(s.conditions.parentId, id))).toEqual([]);
  });

  it("step 3, a medication, stopping it, and No regular medications", async () => {
    const user = await signIn();
    const { id } = await create();
    expect((await patchRoute(json("PATCH", { noRegularMeds: true }), ctx({ id }))).status).toBe(
      200,
    );
    expect(await row(s.parents, id)).toMatchObject({ noRegularMeds: true });

    const added = await addMedRoute(
      json("POST", {
        name: "Lisinopril",
        dose: "10 mg",
        schedule: "Morning",
        purpose: "Blood pressure",
      }),
      ctx({ id }),
    );
    const { id: medId } = await added.json();
    expect(await byId(s.medications, medId)).toMatchObject({
      name: "Lisinopril",
      dose: "10 mg",
      schedule: "Morning",
      purpose: "Blood pressure",
      active: true,
    });
    const parent = await row(s.parents, id);
    expect(parent).toMatchObject({ noRegularMeds: false, cardUpdatedByUserId: user.id });
    expect(parent.medsUpdatedAt).toBeInstanceOf(Date);

    expect(
      (await stopMedRoute(json("PATCH", { active: false }), ctx({ id, medicationId: medId })))
        .status,
    ).toBe(204);
    const stopped = await byId(s.medications, medId);
    expect(stopped.active).toBe(false);
    expect(stopped.stoppedAt).toBeInstanceOf(Date);
    // Stopping it again changes nothing, not even when it was stopped (Step 8).
    expect(
      (await stopMedRoute(json("PATCH", { active: false }), ctx({ id, medicationId: medId })))
        .status,
    ).toBe(204);
    expect((await byId(s.medications, medId)).stoppedAt).toEqual(stopped.stoppedAt);
    // Step 8 (S10): it can be started again from "No longer taking".
    expect(
      (await stopMedRoute(json("PATCH", { active: true }), ctx({ id, medicationId: medId })))
        .status,
    ).toBe(204);
    expect(await byId(s.medications, medId)).toMatchObject({ active: true, stoppedAt: null });
  });

  it("step 4, contacts in calling order, with one switch for missed check-ins", async () => {
    await signIn();
    const { id } = await create();
    const contacts = [
      {
        name: "Sarah",
        relationship: "daughter",
        phone: "2135550119",
        email: "Sarah@Example.com",
        notifyOnMiss: true,
      },
      { name: "David", relationship: "son", phone: "2135550164", email: "", notifyOnMiss: true },
      { name: "Ana", relationship: "neighbor", phone: "2135550101", notifyOnMiss: false },
    ];
    expect((await putContacts(json("PUT", contacts), ctx({ id }))).status).toBe(204);
    const saved = (
      await db.select().from(s.emergencyContacts).where(eq(s.emergencyContacts.parentId, id))
    ).sort((a, b) => a.callOrder - b.callOrder);
    expect(
      saved.map(({ name, callOrder, phone, email, notifySms, notifyEmail }) => ({
        name,
        callOrder,
        phone,
        email,
        notifySms,
        notifyEmail,
      })),
    ).toEqual([
      {
        name: "Sarah",
        callOrder: 1,
        phone: "+12135550119",
        email: "sarah@example.com",
        notifySms: true,
        notifyEmail: true,
      },
      {
        name: "David",
        callOrder: 2,
        phone: "+12135550164",
        email: null,
        notifySms: true,
        notifyEmail: false,
      },
      {
        name: "Ana",
        callOrder: 3,
        phone: "+12135550101",
        email: null,
        notifySms: false,
        notifyEmail: false,
      },
    ]);

    // Reordering keeps each person and renumbers them.
    const [sarah, david, ana] = saved;
    const reordered = [ana, sarah, david].map((c) => ({
      id: c.id,
      name: c.name,
      relationship: c.relationship,
      phone: c.phone,
      email: c.email,
      notifyOnMiss: c.notifySms,
    }));
    expect((await putContacts(json("PUT", reordered), ctx({ id }))).status).toBe(204);
    const after = await db
      .select()
      .from(s.emergencyContacts)
      .where(eq(s.emergencyContacts.parentId, id));
    expect(Object.fromEntries(after.map((c) => [c.id, c.callOrder]))).toEqual({
      [ana.id]: 1,
      [sarah.id]: 2,
      [david.id]: 3,
    });
  });

  it("step 4, doctors with their after-hours phone", async () => {
    await signIn();
    const { id } = await create();
    const doctors = [
      {
        name: "Dr. Patel",
        officePhone: "(213) 555-0173",
        afterHoursPhone: "(213) 555-0190",
        specialty: "",
      },
    ];
    expect((await putDoctors(json("PUT", doctors), ctx({ id }))).status).toBe(204);
    const [doctor] = await db.select().from(s.doctors).where(eq(s.doctors.parentId, id));
    expect(doctor).toMatchObject({
      name: "Dr. Patel",
      officePhone: "+12135550173",
      afterHoursPhone: "+12135550190",
      specialty: null,
    });
  });

  it("step 4, insurance with both card photos, once their files exist", async () => {
    await signIn();
    const { id } = await create();
    const upload = async (title: string, put = true) => {
      const started = await (
        await startUploadRoute(
          json("POST", { kind: "insurance", title, contentType: "image/jpeg", sizeBytes: 3 }),
          ctx({ id }),
        )
      ).json();
      if (put) await putFile(started.upload.url);
      return started.documentId as string;
    };
    const missing = await upload("front", false);
    const cover = {
      kind: "medicare",
      planName: "Medicare",
      memberId: "1EG4-TE5-MK72",
      groupNumber: "",
      frontDocumentId: missing,
    };
    const [status, body] = await read(await putInsurance(json("PUT", cover), ctx({ id })));
    expect([status, body.fields]).toEqual([
      422,
      { frontDocumentId: "That photo didn’t finish uploading. Please try again." },
    ]);

    const [front, back] = [await upload("front"), await upload("back")];
    expect(
      (
        await putInsurance(
          json("PUT", { ...cover, frontDocumentId: front, backDocumentId: back }),
          ctx({ id }),
        )
      ).status,
    ).toBe(204);
    const [saved] = await db.select().from(s.insurance).where(eq(s.insurance.parentId, id));
    expect(saved).toMatchObject({
      kind: "medicare",
      planName: "Medicare",
      memberId: "1EG4-TE5-MK72",
      groupNumber: null,
      frontDocumentId: front,
      backDocumentId: back,
    });

    expect((await putInsurance(json("PUT", null), ctx({ id }))).status).toBe(204);
    expect(await db.select().from(s.insurance).where(eq(s.insurance.parentId, id))).toEqual([]);
  });

  it("step 5, the parent’s phone and the check-in, without touching the card", async () => {
    await signIn();
    const { id } = await create();
    const before = await row(s.parents, id);
    const response = await patchRoute(
      json("PATCH", { phone: "(213) 555-0147", checkinTime: "09:00", graceMinutes: 240 }),
      ctx({ id }),
    );
    expect(response.status).toBe(200);
    const after = await row(s.parents, id);
    expect(after).toMatchObject({
      phone: "+12135550147",
      checkinTime: "09:00:00",
      graceMinutes: 240,
    });
    expect(after.cardUpdatedAt).toEqual(before.cardUpdatedAt);
    for (const bad of [{ graceMinutes: 90 }, { checkinTime: "9am" }, { phone: "555" }]) {
      expect((await patchRoute(json("PATCH", bad), ctx({ id }))).status).toBe(422);
    }
  });

  it("step 5, an invite stores only its hash and returns the link once", async () => {
    await signIn();
    const { id } = await create();
    const [status, body] = await read(
      await inviteRoute(
        json("POST", { name: "Cousin Ana", relationship: "", role: "viewer" }),
        ctx({ id }),
      ),
    );
    expect(status).toBe(201);
    const token = new URL(body.url).pathname.split("/").at(-1)!;
    const [invite] = await db
      .select()
      .from(s.memberships)
      .where(eq(s.memberships.invitedName, "Cousin Ana"));
    expect(invite).toMatchObject({
      role: "viewer",
      status: "invited",
      userId: null,
      relationship: null,
    });
    expect(JSON.stringify(invite)).not.toContain(token);
    expect(invite.inviteExpiresAt!.getTime() - Date.now()).toBeGreaterThan(6.9 * DAY);
  });

  it("a new senior link stops the old one", async () => {
    await signIn();
    const { id, seniorLink } = await create();
    const [status, body] = await read(await seniorLinkRoute(json("POST"), ctx({ id })));
    expect(status).toBe(201);
    expect(await openSeniorLink(new URL(seniorLink).pathname.split("/").at(-1)!)).toBe(false);
    expect(await openSeniorLink(new URL(body.seniorLink).pathname.split("/").at(-1)!)).toBe(true);
  });

  it("unknown keys are refused rather than silently ignored", async () => {
    await signIn();
    const { id } = await create();
    expect(
      (await patchRoute(json("PATCH", { deletedAt: new Date().toISOString() }), ctx({ id })))
        .status,
    ).toBe(422);
    expect((await row(s.parents, id)).deletedAt).toBeNull();
  });
});

async function putFile(url: string) {
  const { pathname, searchParams } = new URL(url, "http://localhost");
  const key = pathname.replace("/api/dev/storage/", "").split("/");
  const request = new Request(`http://localhost${pathname}?${searchParams}`, {
    method: "PUT",
    body: new Uint8Array([1, 2, 3]),
    headers: { "content-type": "image/jpeg" },
  });
  const response = await devStoragePut(request, ctx({ key }));
  expect(response.status).toBe(200);
}

describe("photos", () => {
  it("a photo is linked only after its file was uploaded, and only to its own parent", async () => {
    await signIn();
    const { id } = await create();
    const started = await (
      await startUploadRoute(
        json("POST", { kind: "photo", title: "Photo", contentType: "image/png", sizeBytes: 3 }),
        ctx({ id }),
      )
    ).json();
    expect(
      (await patchRoute(json("PATCH", { photoDocumentId: started.documentId }), ctx({ id })))
        .status,
    ).toBe(422);
    await putFile(started.upload.url);
    expect(
      (await patchRoute(json("PATCH", { photoDocumentId: started.documentId }), ctx({ id })))
        .status,
    ).toBe(200);
    const view = await (await getRoute(json("GET"), ctx({ id }))).json();
    expect(view.photoUrl).toMatch(
      new RegExp(`^/api/dev/storage/parents/${id}/${started.documentId}\\?expires=\\d+&sig=`),
    );

    const other = await create();
    expect(
      (
        await patchRoute(
          json("PATCH", { photoDocumentId: started.documentId }),
          ctx({ id: other.id }),
        )
      ).status,
    ).toBe(422);
  });

  it.each([
    [
      { contentType: "application/pdf", sizeBytes: 3 },
      "Please choose a photo (JPEG, PNG, WebP or HEIC).",
    ],
    [
      { contentType: "image/jpeg", sizeBytes: 11 * 1024 * 1024 },
      "Please choose a photo under 10 MB.",
    ],
  ])("refuses %j", async (file, message) => {
    await signIn();
    const { id } = await create();
    const [status, body] = await read(
      await startUploadRoute(json("POST", { kind: "photo", title: "Photo", ...file }), ctx({ id })),
    );
    expect(status).toBe(422);
    expect(Object.values(body.fields)).toEqual([message]);
  });

  it("an upload link stops working after 5 minutes", async () => {
    await signIn();
    const { id } = await create();
    const started = await (
      await startUploadRoute(
        json("POST", { kind: "photo", title: "Photo", contentType: "image/png", sizeBytes: 3 }),
        ctx({ id }),
      )
    ).json();
    const { pathname, search } = new URL(started.upload.url, "http://localhost");
    const key = pathname.replace("/api/dev/storage/", "").split("/");
    const put = () =>
      devStoragePut(
        new Request(`http://localhost${pathname}${search}`, {
          method: "PUT",
          body: new Uint8Array([1]),
        }),
        ctx({ key }),
      );
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5 * 60_000 + 1000 });
    try {
      expect((await put()).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
    expect((await put()).status).toBe(200);
  });

  it("the stand-in for S3 refuses a wrong or expired signature", async () => {
    await signIn();
    const { id } = await create();
    const started = await (
      await startUploadRoute(
        json("POST", { kind: "photo", title: "Photo", contentType: "image/png", sizeBytes: 3 }),
        ctx({ id }),
      )
    ).json();
    const { pathname } = new URL(started.upload.url, "http://localhost");
    const key = pathname.replace("/api/dev/storage/", "").split("/");
    for (const query of [
      "",
      "?expires=9999999999999&sig=x",
      `?expires=1&sig=${new URL(started.upload.url, "http://x").searchParams.get("sig")}`,
    ]) {
      const request = new Request(`http://localhost${pathname}${query}`, {
        method: "PUT",
        body: new Uint8Array([1]),
      });
      expect((await devStoragePut(request, ctx({ key }))).status).toBe(403);
    }
  });
});

describe("date of birth", () => {
  const today = new Date("2026-12-02T12:00:00Z");

  it.each([
    ["1948-03-04", 78, null],
    ["1986-12-02", 40, null],
    ["1986-12-03", 39, "That makes them 39. Is the year right?"],
    ["2020-01-01", 6, "That makes them 6. Is the year right?"],
  ])("%s is %i years old, warning: %j", (dob, age, warning) => {
    expect(ageOn(dob, today)).toBe(age);
    expect(dobWarning(dob, today)).toBe(warning);
  });

  it("a young date is a question, not an error: it still saves", () => {
    expect(profileSchema.safeParse({ ...PROFILE, dateOfBirth: "2000-01-01" }).success).toBe(true);
  });

  it.each([
    ["3000-01-01", "That date is in the future. Please check it."],
    ["1800-01-01", "Please check the year."],
    ["1948-13-01", "Please add their date of birth, like March 4, 1948."],
    ["", "Please add their date of birth."],
  ])("%j is an error: %s", (dateOfBirth, message) => {
    const result = profileSchema.safeParse({ ...PROFILE, dateOfBirth });
    expect(result.success ? null : result.error.issues[0].message).toBe(message);
  });
});

describe("setup checklist, from what is filled in", () => {
  const items = async (id: string) =>
    Object.fromEntries(
      (
        (await (await getRoute(json("GET"), ctx({ id }))).json()).checklist as {
          key: string;
          done: boolean;
        }[]
      ).map((i) => [i.key, i.done]),
    );

  it("starts with nothing done, and each step ticks its own item", async () => {
    await signIn();
    const { id } = await create();
    expect(await items(id)).toEqual({
      card: false,
      meds: false,
      contacts: false,
      family: false,
      checkin: false,
    });

    await patchRoute(json("PATCH", { dnrStatus: "no" }), ctx({ id }));
    await patchRoute(json("PATCH", { noRegularMeds: true }), ctx({ id }));
    await putContacts(
      json("PUT", [
        { name: "Sarah", relationship: "daughter", phone: "2135550119", notifyOnMiss: true },
      ]),
      ctx({ id }),
    );
    await inviteRoute(json("POST", { name: "David", role: "viewer" }), ctx({ id }));
    await patchRoute(json("PATCH", { checkinTime: "09:00" }), ctx({ id }));
    expect(await items(id)).toEqual({
      card: true,
      meds: true,
      contacts: true,
      family: true,
      checkin: true,
    });
    expect((await (await getRoute(json("GET"), ctx({ id }))).json()).showChecklist).toBe(false);
  });

  it.each([
    [
      "a condition",
      (id: string) => putConditions(json("PUT", [{ name: "Diabetes" }]), ctx({ id })),
    ],
    [
      "an allergy",
      (id: string) => putAllergies(json("PUT", [{ allergen: "Penicillin" }]), ctx({ id })),
    ],
  ])("the card counts as started with %s", async (_what, add) => {
    await signIn();
    const { id } = await create();
    await add(id);
    expect((await items(id)).card).toBe(true);
  });

  it("a stopped medication alone does not count", async () => {
    await signIn();
    const { id } = await create();
    const { id: medId } = await (
      await addMedRoute(json("POST", { name: "A", dose: "1", schedule: "Morning" }), ctx({ id }))
    ).json();
    expect((await items(id)).meds).toBe(true);
    await stopMedRoute(json("PATCH", { active: false }), ctx({ id, medicationId: medId }));
    expect((await items(id)).meds).toBe(false);
  });

  it("hiding it keeps it hidden, even with items left", async () => {
    await signIn();
    const { id } = await create();
    await patchRoute(json("PATCH", { checklistDismissed: true }), ctx({ id }));
    expect((await (await getRoute(json("GET"), ctx({ id }))).json()).showChecklist).toBe(false);
  });
});

describe("card freshness (D4/Q1)", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  const ago = (days: number) => new Date(now.getTime() - days * DAY);

  it("is stale after more than 30 days: 29 is fresh, 30 is fresh, 31 is stale", () => {
    expect(freshness(ago(29), now)).toMatchObject({ isStale: false, staleDays: null });
    expect(freshness(ago(30), now)).toMatchObject({ isStale: false, staleDays: null });
    expect(freshness(ago(31), now)).toMatchObject({ isStale: true, staleDays: 31 });
    expect(freshness(ago(47.5), now)).toMatchObject({ isStale: true, staleDays: 47 });
  });

  it("is never stale with nothing to date it by", () => {
    expect(freshness(null, now)).toMatchObject({ isStale: false, staleDays: null });
  });
});

describe("today’s check-in, in the senior’s own time zone", () => {
  async function parent(values: Partial<typeof s.parents.$inferInsert>) {
    const [p] = await db
      .insert(s.parents)
      .values({ ...PROFILE, ...values })
      .returning();
    return p;
  }
  const evening = new Date("2026-12-02T05:00:00Z"); // Dec 1, 9 PM in Los Angeles

  it("says when it is not set up, or waiting for the senior’s first visit", async () => {
    expect(await todayStatus(db, await parent({}), evening)).toEqual({ state: "not_set_up" });
    expect(await todayStatus(db, await parent({ checkinTime: "09:00" }), evening)).toEqual({
      state: "waiting_for_first_visit",
    });
  });

  it("is pending, due at the senior’s time, until the day has a row", async () => {
    const p = await parent({ checkinTime: "09:00", seniorTimezone: "America/Los_Angeles" });
    expect(await todayStatus(db, p, evening)).toEqual({ state: "pending", due: "9:00 AM" });
  });

  it("uses the senior’s date, not the server’s", async () => {
    const p = await parent({ checkinTime: "09:00", seniorTimezone: "America/Los_Angeles" });
    await db.insert(s.checkins).values({
      parentId: p.id,
      localDate: "2026-12-01",
      status: "ok",
      dueAt: new Date("2026-12-01T17:00:00Z"),
      graceEndsAt: new Date("2026-12-01T19:00:00Z"),
      checkedInAt: new Date("2026-12-01T16:02:00Z"),
    });
    expect(await todayStatus(db, p, evening)).toEqual({ state: "ok", at: "8:02 AM" });
    expect(await todayStatus(db, p, new Date("2026-12-02T09:00:00Z"))).toEqual({
      state: "pending",
      due: "9:00 AM",
    });
  });

  it("says missed when the day was missed", async () => {
    const p = await parent({ checkinTime: "09:00", seniorTimezone: "America/New_York" });
    await db.insert(s.checkins).values({
      parentId: p.id,
      localDate: "2026-12-02",
      status: "missed",
      dueAt: new Date("2026-12-02T14:00:00Z"),
      graceEndsAt: new Date("2026-12-02T16:00:00Z"),
    });
    expect(await todayStatus(db, p, new Date("2026-12-02T18:00:00Z"))).toEqual({
      state: "missed",
      due: "9:00 AM",
    });
  });
});
