import { randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { PATCH as patchParent } from "@/app/api/v1/parents/[id]/route";
import { POST as startUploadRoute } from "@/app/api/v1/parents/[id]/documents/route";
import * as doctorsList from "@/app/api/v1/parents/[id]/doctors/route";
import * as medsList from "@/app/api/v1/parents/[id]/medications/route";
import * as medRow from "@/app/api/v1/parents/[id]/medications/[medicationId]/route";
import { PUT as devStoragePut } from "@/app/api/dev/storage/[...key]/route.dev";
import { formatTime, shortDate } from "@/components/meds/format";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { duplicateMedication } from "@/lib/validation/parent";
import { getEmergencyCard } from "@/server/emergency-card";
import { getMedications } from "@/server/medications";
import { jar } from "../support/cookie-jar";

vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const DAY = 86_400_000;
const LISINOPRIL = { name: "Lisinopril", dose: "10 mg", schedule: "Morning" };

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

async function signIn(displayName = "Sarah") {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName })
    .returning();
  await setSessionCookie(await createSession(db, user.id));
  return user;
}

async function create() {
  const response = await createRoute(
    json("POST", {
      fullName: "Margaret Ellis",
      dateOfBirth: "1948-03-04",
      primaryLanguage: "English",
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function addMed(id: string, body: object = LISINOPRIL): Promise<string> {
  const response = await call(medsList.POST, "POST", { id }, body);
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

const patch = (id: string, medicationId: string, body: unknown) =>
  call(medRow.PATCH, "PATCH", { id, medicationId }, body);

async function asViewerOf(id: string) {
  const viewer = await signIn("Dan");
  const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  await db
    .insert(s.memberships)
    .values({ circleId: circle.id, userId: viewer.id, role: "viewer", status: "active" });
  return viewer;
}

const medRows = (id: string) =>
  db.select().from(s.medications).where(eq(s.medications.parentId, id));

describe("deactivate, never delete (S10)", () => {
  it("stopping takes it off the card at once but keeps it in No longer taking; restarting brings it back", async () => {
    await signIn();
    const id = await create();
    const keep = await addMed(id, { name: "Metformin", dose: "500 mg", schedule: "Night" });
    const medId = await addMed(id);
    expect((await getEmergencyCard(id))!.medications.map((m) => m.name)).toEqual([
      "Metformin",
      "Lisinopril",
    ]);

    expect((await patch(id, medId, { active: false })).status).toBe(204);
    expect((await getEmergencyCard(id))!.medications.map((m) => m.id)).toEqual([keep]);
    let list = (await getMedications(id))!;
    expect(list.active.map((m) => m.id)).toEqual([keep]);
    expect(list.inactive).toEqual([
      expect.objectContaining({ id: medId, name: "Lisinopril", active: false }),
    ]);
    expect(list.inactive[0].stoppedAt).toBeInstanceOf(Date);

    expect((await patch(id, medId, { active: true })).status).toBe(204);
    expect((await getEmergencyCard(id))!.medications.map((m) => m.id)).toEqual([keep, medId]);
    list = (await getMedications(id))!;
    expect(list.inactive).toEqual([]);
    expect(list.active.find((m) => m.id === medId)).toMatchObject({ stoppedAt: null });
  });

  it("DELETE only stops it: the row is still there, in history", async () => {
    await signIn();
    const id = await create();
    const medId = await addMed(id);
    expect((await call(medRow.DELETE, "DELETE", { id, medicationId: medId })).status).toBe(204);
    const rows = await medRows(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: medId, active: false });
    expect((await getEmergencyCard(id))!.medications).toEqual([]);
  });

  it("the most recently stopped comes first in No longer taking", async () => {
    await signIn();
    const id = await create();
    const first = await addMed(id, { ...LISINOPRIL, name: "First" });
    const second = await addMed(id, { ...LISINOPRIL, name: "Second" });
    await patch(id, first, { active: false });
    await patch(id, second, { active: false });
    await db
      .update(s.medications)
      .set({ stoppedAt: new Date(Date.now() - 5 * DAY) })
      .where(eq(s.medications.id, first));
    expect((await getMedications(id))!.inactive.map((m) => m.name)).toEqual(["Second", "First"]);
  });

  it("restarting a medication makes No regular medications untrue again", async () => {
    await signIn();
    const id = await create();
    const medId = await addMed(id);
    await patch(id, medId, { active: false });
    await call(patchParent, "PATCH", { id }, { noRegularMeds: true });
    await patch(id, medId, { active: true });
    const [parent] = await db.select().from(s.parents).where(eq(s.parents.id, id));
    expect(parent.noRegularMeds).toBe(false);
  });
});

describe("editing (PATCH /medications/:id)", () => {
  it("changes only the keys sent", async () => {
    await signIn();
    const id = await create();
    const medId = await addMed(id, { ...LISINOPRIL, purpose: "Blood pressure", times: ["08:00"] });
    expect((await patch(id, medId, { dose: "20 mg" })).status).toBe(204);
    const [row] = await medRows(id);
    expect(row).toMatchObject({
      name: "Lisinopril",
      dose: "20 mg",
      schedule: "Morning",
      purpose: "Blood pressure",
      times: ["08:00"],
      active: true,
    });
  });

  it("keeps times as a sorted list without repeats, and refuses bad ones", async () => {
    await signIn();
    const id = await create();
    const medId = await addMed(id, { ...LISINOPRIL, times: ["20:00", "08:00", "08:00"] });
    expect((await medRows(id))[0].times).toEqual(["08:00", "20:00"]);

    const bad = await patch(id, medId, { times: ["8am"] });
    expect(bad.status).toBe(422);
    expect((await bad.json()).fields["times.0"]).toBe("Please choose a time, like 8:00 AM.");
    const many = await patch(id, medId, {
      times: ["01:00", "02:00", "03:00", "04:00", "05:00", "06:00", "07:00"],
    });
    expect(many.status).toBe(422);
    expect((await medRows(id))[0].times).toEqual(["08:00", "20:00"]);
  });

  it("refuses unknown keys, an empty name, and another family's doctor", async () => {
    await signIn();
    const id = await create();
    const medId = await addMed(id);
    expect((await patch(id, medId, { parentId: randomUUID() })).status).toBe(422);
    const empty = await patch(id, medId, { name: " " });
    expect(empty.status).toBe(422);
    expect((await empty.json()).fields.name).toBe(
      "Enter the medication name — the name on the bottle works.",
    );

    const other = await create();
    const doctor = await call(
      doctorsList.POST,
      "POST",
      { id: other },
      { name: "Dr. Patel", officePhone: "2135550103" },
    );
    const { id: doctorId } = (await doctor.json()) as { id: string };
    const foreign = await patch(id, medId, { doctorId });
    expect(foreign.status).toBe(422);
    expect((await medRows(id))[0]).toMatchObject({ name: "Lisinopril", doctorId: null });
  });

  it("another family's medication, or a bad id, is not found and untouched", async () => {
    await signIn();
    const theirs = await create();
    const theirMed = await addMed(theirs);
    const mine = await create();
    expect((await patch(mine, theirMed, { name: "X" })).status).toBe(404);
    expect((await patch(mine, theirMed, { active: false })).status).toBe(404);
    expect((await call(medRow.DELETE, "DELETE", { id: mine, medicationId: theirMed })).status).toBe(
      404,
    );
    expect((await patch(mine, "not-an-id", { name: "X" })).status).toBe(404);
    expect((await medRows(theirs))[0]).toMatchObject({ name: "Lisinopril", active: true });
  });

  it("a bottle photo is linked only once its file was really uploaded", async () => {
    await signIn();
    const id = await create();
    const started = await (
      await call(
        startUploadRoute,
        "POST",
        { id },
        { kind: "photo", title: "Bottle: Lisinopril", contentType: "image/png", sizeBytes: 3 },
      )
    ).json();
    const early = await call(
      medsList.POST,
      "POST",
      { id },
      {
        ...LISINOPRIL,
        bottleDocumentId: started.documentId,
      },
    );
    expect(early.status).toBe(422);
    expect((await early.json()).fields.bottleDocumentId).toMatch(/didn’t finish uploading/);
    expect(await medRows(id)).toEqual([]);

    const { pathname, searchParams } = new URL(started.upload.url, "http://localhost");
    const put = await devStoragePut(
      new Request(`http://localhost${pathname}?${searchParams}`, {
        method: "PUT",
        body: new Uint8Array([1, 2, 3]),
        headers: { "content-type": "image/png" },
      }),
      { params: Promise.resolve({ key: pathname.replace("/api/dev/storage/", "").split("/") }) },
    );
    expect(put.status).toBe(200);
    await addMed(id, { ...LISINOPRIL, bottleDocumentId: started.documentId });
    const [med] = (await getMedications(id))!.active;
    expect(med.bottlePhotoUrl).toMatch(
      new RegExp(`^/api/dev/storage/parents/${id}/${started.documentId}\\?`),
    );
  });
});

describe("Last updated [date] by [name]", () => {
  it("moves on every save, add, edit, stop and restart, with who did it", async () => {
    await signIn("Sarah");
    const id = await create();
    expect((await getMedications(id))!.lastUpdated).toBeNull();
    const medId = await addMed(id);
    let list = (await getMedications(id))!;
    expect(list.lastUpdated?.by).toBe("Sarah");

    const age = () =>
      db
        .update(s.medications)
        .set({ updatedAt: new Date(Date.now() - 10 * DAY) })
        .where(eq(s.medications.parentId, id));
    const steps: [string, () => Promise<Response>][] = [
      ["edit", () => patch(id, medId, { dose: "20 mg" })],
      ["stop", () => patch(id, medId, { active: false })],
      ["restart", () => patch(id, medId, { active: true })],
      ["add", () => call(medsList.POST, "POST", { id }, { ...LISINOPRIL, name: "Aspirin" })],
    ];
    for (const [what, step] of steps) {
      await age();
      expect((await getMedications(id))!.lastUpdated!.at.getTime(), what).toBeLessThan(
        Date.now() - 9 * DAY,
      );
      expect((await step()).status, what).toBeLessThan(300);
      list = (await getMedications(id))!;
      expect(Date.now() - list.lastUpdated!.at.getTime(), what).toBeLessThan(60_000);
    }

    // A second Admin's change names them.
    const owner = jar.value;
    const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
    const brother = await signIn("Tom");
    await db
      .insert(s.memberships)
      .values({ circleId: circle.id, userId: brother.id, role: "admin", status: "active" });
    await patch(id, medId, { schedule: "Night" });
    expect((await getMedications(id))!.lastUpdated?.by).toBe("Tom");
    jar.value = owner;

    const actions = await db
      .select({ action: s.auditLog.action })
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, id), like(s.auditLog.action, "medication.%")));
    expect(actions.map((a) => a.action).sort()).toEqual(
      [
        "medication.added",
        "medication.added",
        "medication.edited",
        "medication.edited",
        "medication.restarted",
        "medication.stopped",
      ].sort(),
    );
  });

  it("a medication edit is a card edit: it clears the 30-day stale warning", async () => {
    await signIn();
    const id = await create();
    const medId = await addMed(id);
    await db
      .update(s.medications)
      .set({ updatedAt: new Date(Date.now() - 31 * DAY) })
      .where(eq(s.medications.id, medId));
    expect((await getEmergencyCard(id))!.meta.isStale).toBe(true);
    await patch(id, medId, { purpose: "Blood pressure" });
    expect((await getEmergencyCard(id))!.meta.isStale).toBe(false);
    const [parent] = await db.select().from(s.parents).where(eq(s.parents.id, id));
    expect(Date.now() - parent.medsUpdatedAt!.getTime()).toBeLessThan(60_000);
  });
});

describe("the household pharmacy line (D1, Spec §8.1)", () => {
  it("comes from the parent's own fields, so the two never disagree", async () => {
    await signIn();
    const id = await create();
    expect((await getMedications(id))!.pharmacyName).toBeNull();
    await call(patchParent, "PATCH", { id }, { pharmacyName: "Main St Pharmacy" });
    const response = await call(medsList.GET, "GET", { id });
    expect(response.status).toBe(200);
    expect((await response.json()).pharmacyName).toBe("Main St Pharmacy");
    expect((await getEmergencyCard(id))!.profile.pharmacyName).toBe("Main St Pharmacy");
  });
});

describe("who may read and change medications", () => {
  it("a Viewer reads the list, but cannot POST, PATCH or DELETE", async () => {
    await signIn();
    const id = await create();
    const medId = await addMed(id);
    await asViewerOf(id);

    const list = await call(medsList.GET, "GET", { id });
    expect(list.status).toBe(200);
    expect((await list.json()).active).toHaveLength(1);
    expect((await call(medsList.POST, "POST", { id }, LISINOPRIL)).status).toBe(403);
    expect((await patch(id, medId, { dose: "1 mg" })).status).toBe(403);
    expect((await patch(id, medId, { active: false })).status).toBe(403);
    expect((await call(medRow.DELETE, "DELETE", { id, medicationId: medId })).status).toBe(403);
    expect(await medRows(id)).toEqual([expect.objectContaining({ dose: "10 mg", active: true })]);
  });

  it("a stranger gets 403, and signed out is 401", async () => {
    await signIn();
    const id = await create();
    await signIn();
    expect((await call(medsList.GET, "GET", { id })).status).toBe(403);
    jar.clear();
    expect((await call(medsList.GET, "GET", { id })).status).toBe(401);
    expect((await call(medsList.POST, "POST", { id }, LISINOPRIL)).status).toBe(401);
  });

  it("a deleted parent's list is not found", async () => {
    await signIn();
    const id = await create();
    await db.update(s.parents).set({ deletedAt: new Date() }).where(eq(s.parents.id, id));
    expect(await getMedications(id)).toBeNull();
  });
});

describe("the duplicate-name warning", () => {
  const list = [
    { id: "a", name: "Lisinopril" },
    { id: "b", name: "Metformin  ER" },
  ];
  it("fires for the same name, ignoring case and extra spaces", () => {
    expect(duplicateMedication("lisinopril", list)?.id).toBe("a");
    expect(duplicateMedication("  LISINOPRIL ", list)?.id).toBe("a");
    expect(duplicateMedication("metformin er", list)?.id).toBe("b");
  });
  it("does not fire for a different name, an empty one, or the medication being edited", () => {
    expect(duplicateMedication("Lisinopril 20", list)).toBeUndefined();
    expect(duplicateMedication(" ", list)).toBeUndefined();
    expect(duplicateMedication("Lisinopril", list, "a")).toBeUndefined();
  });
  it("is a warning only: the server saves a second one with the same name", async () => {
    await signIn();
    const id = await create();
    await addMed(id);
    await addMed(id);
    expect((await getMedications(id))!.active).toHaveLength(2);
  });
});

describe("how times and dates read", () => {
  it("shows times on a 12-hour clock", () => {
    expect(formatTime("08:00")).toBe("8:00 AM");
    expect(formatTime("00:05")).toBe("12:05 AM");
    expect(formatTime("12:30")).toBe("12:30 PM");
    expect(formatTime("20:15")).toBe("8:15 PM");
  });
  it("shows dates on the parent's calendar when known", () => {
    const late = new Date("2026-11-30T03:00:00Z");
    expect(shortDate(late, "America/Los_Angeles")).toBe("Nov 29");
    expect(shortDate(late, "UTC")).toBe("Nov 30");
  });
});
