import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { PATCH as patchParent } from "@/app/api/v1/parents/[id]/route";
import { GET as cardRoute } from "@/app/api/v1/parents/[id]/emergency-card/route";
import { GET as documentRoute } from "@/app/api/v1/parents/[id]/documents/[documentId]/route";
import * as allergiesList from "@/app/api/v1/parents/[id]/allergies/route";
import * as allergyRow from "@/app/api/v1/parents/[id]/allergies/[allergyId]/route";
import * as conditionsList from "@/app/api/v1/parents/[id]/conditions/route";
import * as conditionRow from "@/app/api/v1/parents/[id]/conditions/[conditionId]/route";
import * as doctorsList from "@/app/api/v1/parents/[id]/doctors/route";
import * as doctorRow from "@/app/api/v1/parents/[id]/doctors/[doctorId]/route";
import * as contactsList from "@/app/api/v1/parents/[id]/emergency-contacts/route";
import * as contactRow from "@/app/api/v1/parents/[id]/emergency-contacts/[contactId]/route";
import * as insuranceList from "@/app/api/v1/parents/[id]/insurance/route";
import * as insuranceRow from "@/app/api/v1/parents/[id]/insurance/[insuranceId]/route";
import { POST as addMedRoute } from "@/app/api/v1/parents/[id]/medications/route";
import { PATCH as stopMedRoute } from "@/app/api/v1/parents/[id]/medications/[medicationId]/route";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { PHONE_MESSAGE } from "@/lib/validation/parent";
import { getEmergencyCard } from "@/server/emergency-card";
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
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) });
type Handler = (request: Request, context: ReturnType<typeof ctx>) => Promise<Response>;
const call = (handler: unknown, method: string, params: Record<string, string>, body?: unknown) =>
  (handler as Handler)(json(method, body), ctx(params));

async function signIn() {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName: "Sarah" })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  return user;
}

async function create() {
  const response = await createRoute(json("POST", PROFILE));
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function add(list: { POST: unknown }, id: string, body: unknown): Promise<string> {
  const response = await call(list.POST, "POST", { id }, body);
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** A whole card: two of everything that can have two, so order and "only active" are visible. */
async function sampleCard() {
  const user = await signIn();
  const id = await create();
  await call(
    patchParent,
    "PATCH",
    { id },
    {
      homeAddress: "12 Elm St, Springfield",
      bloodType: "O+",
      dnrStatus: "yes",
      proxyName: "Sarah Ellis",
      proxyPhone: "(213) 555-0101",
      pharmacyName: "Main St Pharmacy",
      pharmacyPhone: "213-555-0102",
      preferredHospital: "St. Mary’s",
    },
  );
  await add(allergiesList, id, { allergen: "Penicillin", severity: "severe", reaction: "Hives" });
  await add(allergiesList, id, { allergen: "Latex" });
  await add(conditionsList, id, { name: "Type 2 diabetes" });
  const keep = await add({ POST: addMedRoute }, id, {
    name: "Metformin",
    dose: "500 mg",
    schedule: "Morning and night",
    purpose: "Diabetes",
  });
  const stopped = await add({ POST: addMedRoute }, id, {
    name: "Old pill",
    dose: "1 mg",
    schedule: "Morning",
  });
  await call(stopMedRoute, "PATCH", { id, medicationId: stopped }, { active: false });
  await add(doctorsList, id, {
    name: "Dr. Patel",
    officePhone: "2135550103",
    afterHoursPhone: "2135550104",
    specialty: "Family medicine",
  });
  await add(doctorsList, id, { name: "Lee", officePhone: "2135550105" });
  await add(insuranceList, id, { kind: "medicare", planName: "Medicare", memberId: "1EG4" });
  await add(contactsList, id, {
    name: "Sarah",
    relationship: "daughter",
    phone: "2135550106",
    notifyOnMiss: true,
  });
  await add(contactsList, id, {
    name: "Tom",
    relationship: "neighbor",
    phone: "2135550107",
    notifyOnMiss: false,
  });
  return { user, id, keep };
}

describe("GET /parents/:id/emergency-card, the Spec §4 aggregate", () => {
  it("has every section, active medications only, contacts in calling order", async () => {
    const { id, keep } = await sampleCard();
    const response = await call(cardRoute, "GET", { id });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const card = await response.json();

    expect(Object.keys(card).sort()).toEqual(
      [
        "allergies",
        "conditions",
        "directives",
        "doctors",
        "emergencyContacts",
        "insurance",
        "medications",
        "meta",
        "profile",
      ].sort(),
    );
    expect(card.profile).toMatchObject({
      fullName: "Margaret Ellis",
      dateOfBirth: "1948-03-04",
      primaryLanguage: "English",
      homeAddress: "12 Elm St, Springfield",
      bloodType: "O+",
      pharmacyName: "Main St Pharmacy",
      pharmacyPhone: "+12135550102",
      preferredHospital: "St. Mary’s",
      photoUrl: null,
    });
    expect(card.profile.age).toBeGreaterThanOrEqual(78);
    expect(card.allergies.map((a: { allergen: string }) => a.allergen)).toEqual([
      "Penicillin",
      "Latex",
    ]);
    expect(card.allergies[0]).toMatchObject({ severity: "severe", reaction: "Hives" });
    expect(card.conditions).toEqual([{ id: expect.any(String), name: "Type 2 diabetes" }]);
    expect(card.medications).toEqual([
      {
        id: keep,
        name: "Metformin",
        dose: "500 mg",
        schedule: "Morning and night",
        purpose: "Diabetes",
      },
    ]);
    expect(card.doctors.map((d: { name: string }) => d.name)).toEqual(["Dr. Patel", "Lee"]);
    expect(card.doctors[0]).toMatchObject({
      officePhone: "+12135550103",
      afterHoursPhone: "+12135550104",
    });
    expect(card.insurance).toEqual([
      {
        id: expect.any(String),
        kind: "medicare",
        planName: "Medicare",
        memberId: "1EG4",
        groupNumber: null,
        frontPhotoUrl: null,
        backPhotoUrl: null,
      },
    ]);
    expect(card.emergencyContacts).toEqual([
      expect.objectContaining({ name: "Sarah", callOrder: 1, phone: "+12135550106" }),
      expect.objectContaining({ name: "Tom", callOrder: 2 }),
    ]);
    // Nothing private about the contacts or the family leaks onto the card.
    expect(card.emergencyContacts[0]).not.toHaveProperty("email");
    expect(JSON.stringify(card)).not.toMatch(/notify|storage|linkToken/i);
  });

  it("has the directives object, pointing at the newest signed directive when there is one", async () => {
    const { id, user } = await sampleCard();
    let card = (await getEmergencyCard(id))!;
    expect(card.directives).toEqual({
      dnrStatus: "yes",
      proxyName: "Sarah Ellis",
      proxyPhone: "+12135550101",
      documentId: null,
    });
    expect(card.meta.missingFlags).toEqual({ dnrOrProxyEmpty: false, insuranceEmpty: false });

    const document = (title: string, kind: "advance_directive" | "other", createdAt: Date) => ({
      parentId: id,
      title,
      kind,
      storageKey: `parents/${id}/${randomUUID()}`,
      contentType: "application/pdf",
      sizeBytes: 10,
      uploadedByUserId: user.id,
      createdAt,
    });
    const [, newest] = await db
      .insert(s.documents)
      .values([
        document("Old directive", "advance_directive", new Date(Date.now() - 9 * DAY)),
        document("Directive", "advance_directive", new Date(Date.now() - DAY)),
        document("A letter", "other", new Date()),
      ])
      .returning({ id: s.documents.id });
    card = (await getEmergencyCard(id))!;
    expect(card.directives.documentId).toBe(newest.id);

    // The link on the card opens it through a short-lived signed address, for members only.
    const opened = await call(documentRoute, "GET", { id, documentId: newest.id });
    expect(opened.status).toBe(302);
    expect(opened.headers.get("Location")).toMatch(/\/api\/dev\/storage\/parents\//);
    expect((await call(documentRoute, "GET", { id, documentId: randomUUID() })).status).toBe(404);
  });

  it("flags an empty DNR or proxy, and empty insurance, on their own", async () => {
    await signIn();
    const id = await create();
    let card = (await getEmergencyCard(id))!;
    expect(card.directives).toMatchObject({ dnrStatus: "unknown", proxyName: null });
    expect(card.meta.missingFlags).toEqual({ dnrOrProxyEmpty: true, insuranceEmpty: true });

    await call(patchParent, "PATCH", { id }, { dnrStatus: "no" });
    card = (await getEmergencyCard(id))!;
    expect(card.meta.missingFlags.dnrOrProxyEmpty).toBe(true);
    await call(patchParent, "PATCH", { id }, { proxyName: "Sarah Ellis" });
    card = (await getEmergencyCard(id))!;
    expect(card.meta.missingFlags).toEqual({ dnrOrProxyEmpty: false, insuranceEmpty: true });
  });

  it("is null for a deleted parent", async () => {
    await signIn();
    const id = await create();
    await db.update(s.parents).set({ deletedAt: new Date() }).where(eq(s.parents.id, id));
    expect(await getEmergencyCard(id)).toBeNull();
  });
});

describe("last updated and stale (D4, Q1)", () => {
  async function ageRows(
    id: string,
    table: typeof s.medications | typeof s.conditions,
    days: number,
  ) {
    await db
      .update(table)
      .set({ updatedAt: new Date(Date.now() - days * DAY) })
      .where(eq(table.parentId, id));
  }

  it("is the oldest updated_at across active medications and conditions: 29 days fresh, 31 stale", async () => {
    const { id } = await sampleCard();
    await ageRows(id, s.medications, 29);
    let card = (await getEmergencyCard(id))!;
    expect(card.meta.isStale).toBe(false);

    await ageRows(id, s.conditions, 31);
    card = (await getEmergencyCard(id))!;
    expect(card.meta).toMatchObject({ isStale: true, staleDays: 31 });
    expect(card.meta.lastUpdatedAt!.getTime()).toBeLessThan(Date.now() - 30 * DAY);

    // Editing the old condition makes the card only as old as its oldest piece: the medicine.
    const [condition] = await db.select().from(s.conditions).where(eq(s.conditions.parentId, id));
    await call(
      conditionRow.PATCH,
      "PATCH",
      { id, conditionId: condition.id },
      { name: "Diabetes" },
    );
    card = (await getEmergencyCard(id))!;
    expect(card.meta).toMatchObject({ isStale: false, staleDays: null });
    expect(Math.round((Date.now() - card.meta.lastUpdatedAt!.getTime()) / DAY)).toBe(29);
  });

  it("a stopped medication is history and does not age the card", async () => {
    const { id } = await sampleCard();
    await db
      .update(s.medications)
      .set({ updatedAt: new Date(Date.now() - 400 * DAY) })
      .where(eq(s.medications.active, false));
    expect((await getEmergencyCard(id))!.meta.isStale).toBe(false);
  });

  it("the dashboard says the same as the card", async () => {
    const { id } = await sampleCard();
    await ageRows(id, s.medications, 31);
    const { getParent } = await import("@/server/parents");
    expect((await getParent(id))!.staleDays).toBe(31);
    await ageRows(id, s.medications, 29);
    expect((await getParent(id))!.staleDays).toBeNull();
  });

  it("the DNR-empty flag does not depend on staleness, nor staleness on it", async () => {
    const { id } = await sampleCard();
    await ageRows(id, s.medications, 31);
    let card = (await getEmergencyCard(id))!;
    expect(card.meta.isStale).toBe(true);
    expect(card.meta.missingFlags.dnrOrProxyEmpty).toBe(false);

    await ageRows(id, s.medications, 1);
    await db.update(s.parents).set({ dnrStatus: "unknown" }).where(eq(s.parents.id, id));
    card = (await getEmergencyCard(id))!;
    expect(card.meta.isStale).toBe(false);
    expect(card.meta.missingFlags.dnrOrProxyEmpty).toBe(true);
  });
});

describe("who may read and change the card", () => {
  it("a Viewer GETs the card, but every change is 403 and changes nothing", async () => {
    const { id } = await sampleCard();
    const ownerCookie = jar.value;
    const [doctor] = await db.select().from(s.doctors).where(eq(s.doctors.parentId, id));
    const viewer = await signIn();
    const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
    await db
      .insert(s.memberships)
      .values({ circleId: circle.id, userId: viewer.id, role: "viewer", status: "active" });

    const card = await call(cardRoute, "GET", { id });
    expect(card.status).toBe(200);
    expect((await call(doctorsList.GET, "GET", { id })).status).toBe(200);

    const writes: [string, () => Promise<Response>][] = [
      ["profile", () => call(patchParent, "PATCH", { id }, { fullName: "X" })],
      [
        "add doctor",
        () => call(doctorsList.POST, "POST", { id }, { name: "X", officePhone: "2135550109" }),
      ],
      [
        "change doctor",
        () => call(doctorRow.PATCH, "PATCH", { id, doctorId: doctor.id }, { name: "X" }),
      ],
      ["remove doctor", () => call(doctorRow.DELETE, "DELETE", { id, doctorId: doctor.id })],
      ["add allergy", () => call(allergiesList.POST, "POST", { id }, { allergen: "X" })],
      ["add condition", () => call(conditionsList.POST, "POST", { id }, { name: "X" })],
      [
        "add plan",
        () => call(insuranceList.POST, "POST", { id }, { kind: "other", planName: "X" }),
      ],
      [
        "add contact",
        () =>
          call(
            contactsList.POST,
            "POST",
            { id },
            {
              name: "X",
              relationship: "x",
              phone: "2135550109",
              notifyOnMiss: false,
            },
          ),
      ],
    ];
    for (const [what, write] of writes) expect((await write()).status, what).toBe(403);

    jar.value = ownerCookie;
    const after = (await getEmergencyCard(id))!;
    expect(after.profile.fullName).toBe("Margaret Ellis");
    expect(after.doctors.map((d) => d.name)).toEqual(["Dr. Patel", "Lee"]);
    expect(after.allergies).toHaveLength(2);
  });

  it("a stranger cannot read it, and signed out is 401", async () => {
    const { id } = await sampleCard();
    await signIn();
    expect((await call(cardRoute, "GET", { id })).status).toBe(403);
    expect((await call(conditionsList.GET, "GET", { id })).status).toBe(403);
    jar.clear();
    expect((await call(cardRoute, "GET", { id })).status).toBe(401);
  });

  it("a row id from another family is not found, and that row is untouched", async () => {
    const theirs = await sampleCard();
    const [theirDoctor] = await db
      .select()
      .from(s.doctors)
      .where(eq(s.doctors.parentId, theirs.id));
    await signIn();
    const mine = await create();
    const patch = await call(
      doctorRow.PATCH,
      "PATCH",
      { id: mine, doctorId: theirDoctor.id },
      {
        name: "Hacked",
      },
    );
    expect(patch.status).toBe(404);
    const remove = await call(doctorRow.DELETE, "DELETE", { id: mine, doctorId: theirDoctor.id });
    expect(remove.status).toBe(404);
    expect((await call(doctorRow.PATCH, "PATCH", { id: mine, doctorId: "nope" }, {})).status).toBe(
      404,
    );
    const [still] = await db.select().from(s.doctors).where(eq(s.doctors.id, theirDoctor.id));
    expect(still.name).toBe("Dr. Patel");
  });
});

describe("per-section save (D8)", () => {
  const snapshot = async (id: string) => ({
    parent: (await db.select().from(s.parents).where(eq(s.parents.id, id)))[0],
    allergies: await db.select().from(s.allergies).where(eq(s.allergies.parentId, id)),
    conditions: await db.select().from(s.conditions).where(eq(s.conditions.parentId, id)),
    medications: await db.select().from(s.medications).where(eq(s.medications.parentId, id)),
    doctors: await db
      .select()
      .from(s.doctors)
      .where(eq(s.doctors.parentId, id))
      .orderBy(asc(s.doctors.createdAt)),
    insurance: await db.select().from(s.insurance).where(eq(s.insurance.parentId, id)),
    contacts: await db
      .select()
      .from(s.emergencyContacts)
      .where(eq(s.emergencyContacts.parentId, id)),
  });
  const cardStamp = ({
    cardUpdatedAt,
    cardUpdatedByUserId,
    updatedAt,
    ...rest
  }: typeof s.parents.$inferSelect) => {
    void cardUpdatedAt;
    void cardUpdatedByUserId;
    void updatedAt;
    return rest;
  };

  it("changing one doctor touches only that doctor", async () => {
    const { id } = await sampleCard();
    const before = await snapshot(id);
    const [patel, lee] = before.doctors;
    const response = await call(
      doctorRow.PATCH,
      "PATCH",
      { id, doctorId: lee.id },
      {
        afterHoursPhone: "213 555 0110",
      },
    );
    expect(response.status).toBe(204);
    const after = await snapshot(id);
    expect(after.doctors[0]).toEqual(patel);
    expect(after.doctors[1]).toMatchObject({
      ...lee,
      afterHoursPhone: "+12135550110",
      updatedAt: expect.any(Date),
    });
    for (const section of [
      "allergies",
      "conditions",
      "medications",
      "insurance",
      "contacts",
    ] as const)
      expect(after[section], section).toEqual(before[section]);
    expect(cardStamp(after.parent)).toEqual(cardStamp(before.parent));
    // The card still records who changed it and when.
    expect(after.parent.cardUpdatedAt!.getTime()).toBeGreaterThan(
      before.parent.cardUpdatedAt!.getTime(),
    );
  });

  it("changing the directives on the parent touches no list", async () => {
    const { id } = await sampleCard();
    const before = await snapshot(id);
    const response = await call(
      patchParent,
      "PATCH",
      { id },
      { dnrStatus: "no", proxyName: "Tom" },
    );
    expect(response.status).toBe(200);
    const after = await snapshot(id);
    for (const section of [
      "allergies",
      "conditions",
      "medications",
      "doctors",
      "insurance",
      "contacts",
    ] as const)
      expect(after[section], section).toEqual(before[section]);
    expect(after.parent).toMatchObject({
      dnrStatus: "no",
      proxyName: "Tom",
      proxyPhone: before.parent.proxyPhone,
      pharmacyName: before.parent.pharmacyName,
      fullName: before.parent.fullName,
    });
  });

  it("a PATCH changes only the keys sent: a severity left out is kept", async () => {
    const { id } = await sampleCard();
    const [penicillin] = await db
      .select()
      .from(s.allergies)
      .where(and(eq(s.allergies.parentId, id), eq(s.allergies.allergen, "Penicillin")));
    await call(
      allergyRow.PATCH,
      "PATCH",
      { id, allergyId: penicillin.id },
      {
        reaction: "Swelling",
      },
    );
    const [after] = await db.select().from(s.allergies).where(eq(s.allergies.id, penicillin.id));
    expect(after).toMatchObject({
      allergen: "Penicillin",
      severity: "severe",
      reaction: "Swelling",
    });
  });

  it("unknown keys, and an id in the body, are refused", async () => {
    const { id } = await sampleCard();
    const [condition] = await db.select().from(s.conditions).where(eq(s.conditions.parentId, id));
    for (const [handler, method, params, body] of [
      [conditionsList.POST, "POST", { id }, { name: "A", id: randomUUID() }],
      [conditionsList.POST, "POST", { id }, { name: "A", parentId: randomUUID() }],
      [conditionRow.PATCH, "PATCH", { id, conditionId: condition.id }, { parentId: randomUUID() }],
    ] as const) {
      const response = await call(handler, method, params, body);
      expect(response.status).toBe(422);
    }
  });

  it("each section can be read, added to, changed and removed one row at a time", async () => {
    await signIn();
    const id = await create();
    const sections = [
      [conditionsList, conditionRow, "conditionId", { name: "Asthma" }, { name: "Mild asthma" }],
      [allergiesList, allergyRow, "allergyId", { allergen: "Nuts" }, { severity: "mild" }],
      [
        doctorsList,
        doctorRow,
        "doctorId",
        { name: "Ng", officePhone: "+12135550111" },
        { specialty: "Heart" },
      ],
      [
        insuranceList,
        insuranceRow,
        "insuranceId",
        { kind: "private", planName: "Aetna" },
        { groupNumber: "G1" },
      ],
      [
        contactsList,
        contactRow,
        "contactId",
        { name: "Ana", relationship: "cousin", phone: "+12135550112", notifyOnMiss: false },
        { relationship: "niece" },
      ],
    ] as const;
    for (const [list, one, key, created, change] of sections) {
      const rowId = await add(list, id, created);
      expect((await call(one.PATCH, "PATCH", { id, [key]: rowId }, change)).status).toBe(204);
      const listed = (await (await call(list.GET, "GET", { id })).json()) as Record<
        string,
        unknown
      >[];
      expect(listed, key).toEqual([expect.objectContaining({ id: rowId, ...created, ...change })]);
      expect(listed[0], key).not.toHaveProperty("parentId");
      expect((await call(one.DELETE, "DELETE", { id, [key]: rowId })).status).toBe(204);
      expect(await (await call(list.GET, "GET", { id })).json(), key).toEqual([]);
      expect((await call(one.DELETE, "DELETE", { id, [key]: rowId })).status).toBe(404);
    }
    const audit = await db.select().from(s.auditLog).where(eq(s.auditLog.parentId, id));
    expect(audit.filter((row) => row.action === "card.edited")).toHaveLength(15);
  });
});

describe("emergency contacts keep a calling order", () => {
  it("adds at the end, moves to a position, and closes the gap when one is removed", async () => {
    await signIn();
    const id = await create();
    const contact = (name: string) => ({
      name,
      relationship: "friend",
      phone: "2135550113",
      notifyOnMiss: false,
    });
    const a = await add(contactsList, id, contact("A"));
    const b = await add(contactsList, id, contact("B"));
    const c = await add(contactsList, id, contact("C"));
    const order = async () =>
      (await getEmergencyCard(id))!.emergencyContacts.map((x) => [x.name, x.callOrder]);
    expect(await order()).toEqual([
      ["A", 1],
      ["B", 2],
      ["C", 3],
    ]);

    await call(contactRow.PATCH, "PATCH", { id, contactId: c }, { position: 1 });
    expect(await order()).toEqual([
      ["C", 1],
      ["A", 2],
      ["B", 3],
    ]);
    await call(contactRow.PATCH, "PATCH", { id, contactId: c }, { position: 99 });
    expect(await order()).toEqual([
      ["A", 1],
      ["B", 2],
      ["C", 3],
    ]);
    await call(contactRow.DELETE, "DELETE", { id, contactId: a });
    expect(await order()).toEqual([
      ["B", 1],
      ["C", 2],
    ]);
    void b;
  });

  it("one switch means texts, and email too only when there is an address", async () => {
    await signIn();
    const id = await create();
    const contactId = await add(contactsList, id, {
      name: "Ana",
      relationship: "cousin",
      phone: "2135550114",
      notifyOnMiss: true,
    });
    const stored = async () =>
      (await db.select().from(s.emergencyContacts).where(eq(s.emergencyContacts.id, contactId)))[0];
    expect(await stored()).toMatchObject({ notifySms: true, notifyEmail: false });
    await call(contactRow.PATCH, "PATCH", { id, contactId }, { email: "Ana@Example.com" });
    expect(await stored()).toMatchObject({
      email: "ana@example.com",
      notifySms: true,
      notifyEmail: true,
    });
    await call(contactRow.PATCH, "PATCH", { id, contactId }, { notifyOnMiss: false });
    expect(await stored()).toMatchObject({ notifySms: false, notifyEmail: false });
  });
});

describe("insurance can hold more than one plan", () => {
  it("the wizard edits only the first plan, and leaves the others alone", async () => {
    await signIn();
    const id = await create();
    await add(insuranceList, id, { kind: "medicare", planName: "Medicare" });
    await add(insuranceList, id, { kind: "private", planName: "Medigap" });
    const response = await call(
      insuranceList.PUT,
      "PUT",
      { id },
      {
        kind: "medicare",
        planName: "Medicare Part B",
      },
    );
    expect(response.status).toBe(204);
    const plans = (await getEmergencyCard(id))!.insurance.map((p) => p.planName);
    expect(plans).toEqual(["Medicare Part B", "Medigap"]);
    await call(insuranceList.PUT, "PUT", { id }, null);
    expect((await getEmergencyCard(id))!.insurance.map((p) => p.planName)).toEqual(["Medigap"]);
  });

  it("a plan's card photo must be its own parent's uploaded file", async () => {
    await signIn();
    const id = await create();
    const response = await call(
      insuranceList.POST,
      "POST",
      { id },
      {
        kind: "other",
        planName: "X",
        frontDocumentId: randomUUID(),
      },
    );
    expect(response.status).toBe(422);
    expect((await response.json()).fields.frontDocumentId).toMatch(/didn’t finish uploading/);
  });
});

describe("phone numbers", () => {
  it.each([
    [doctorsList, { name: "Ng", officePhone: "555-01" }, "officePhone"],
    [
      doctorsList,
      { name: "Ng", officePhone: "2135550115", afterHoursPhone: "12" },
      "afterHoursPhone",
    ],
    [contactsList, { name: "A", relationship: "b", phone: "abc", notifyOnMiss: false }, "phone"],
  ] as const)(
    "a number that cannot be read says the Spec’s words (%#)",
    async (list, body, field) => {
      await signIn();
      const id = await create();
      const response = await call(list.POST, "POST", { id }, body);
      expect(response.status).toBe(422);
      expect((await response.json()).fields[field]).toBe("Enter a 10-digit phone number.");
    },
  );

  it("the profile phones use the same words", async () => {
    await signIn();
    const id = await create();
    const response = await call(
      patchParent,
      "PATCH",
      { id },
      { proxyPhone: "12", pharmacyPhone: "x" },
    );
    expect(await response.json()).toMatchObject({
      fields: { proxyPhone: PHONE_MESSAGE, pharmacyPhone: PHONE_MESSAGE },
    });
    expect(PHONE_MESSAGE).toBe("Enter a 10-digit phone number.");
  });
});
