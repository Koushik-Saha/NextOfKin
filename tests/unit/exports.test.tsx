import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { GET as jsonRoute } from "@/app/api/v1/parents/[id]/export.json/route";
import { GET as pdfRoute } from "@/app/api/v1/parents/[id]/export.pdf/route";
import * as linksRoute from "@/app/api/v1/parents/[id]/share-links/route";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { localStorage } from "@/lib/storage";
import { MIN_PT, PDF_STYLES, renderCardPdf } from "@/server/card-pdf";
import type { EmergencyCard } from "@/server/emergency-card";
import { fileSlug, withoutHashes } from "@/server/exports";
import { jar } from "../support/cookie-jar";
import { positions, readPdf } from "../support/pdf-text";
import { recordUmami } from "../support/umami";

vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
beforeEach(() => jar.clear());

const FOOTER = "Last updated Nov 30, 2026 · Not a medical device. In an emergency call 911.";
// A 1×1 white PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==",
  "base64",
);

const med = (n: number) => ({
  id: `m${n}`,
  name: `Medicine${n}`,
  dose: "10 mg",
  schedule: "Every morning",
  purpose: "Blood pressure",
});

/** The golden card: Margaret, as the sample parent, with one of each section filled in. */
function fixture(change: Partial<EmergencyCard> = {}): EmergencyCard {
  return {
    profile: {
      id: randomUUID(),
      fullName: "Margaret Ellis",
      dateOfBirth: "1948-03-04",
      age: 78,
      primaryLanguage: "English",
      homeAddress: "12 Elm St, Springfield",
      bloodType: "O+",
      photoUrl: null,
      pharmacyName: "Main St Pharmacy",
      pharmacyPhone: "+12135550104",
      preferredHospital: "St. Mary's",
      noRegularMeds: false,
    },
    allergies: [{ id: "a1", allergen: "Penicillin", reaction: "Hives", severity: "severe" }],
    conditions: [{ id: "c1", name: "Type 2 diabetes" }],
    medications: [med(1), med(2), med(3)],
    doctors: [
      {
        id: "d1",
        name: "Patel",
        specialty: "Cardiology",
        officePhone: "+12135550101",
        afterHoursPhone: "+12135550102",
      },
    ],
    insurance: [
      {
        id: "i1",
        kind: "medicare",
        planName: "Medicare Part B",
        memberId: "1EG4-TE5-MK72",
        groupNumber: null,
        frontPhotoUrl: null,
        backPhotoUrl: null,
      },
    ],
    emergencyContacts: [
      { id: "e1", name: "Sarah", relationship: "daughter", phone: "+12135550106", callOrder: 1 },
      { id: "e2", name: "David", relationship: "son", phone: "+12135550107", callOrder: 2 },
    ],
    directives: {
      dnrStatus: "yes",
      proxyName: "Sarah Ellis",
      proxyPhone: "+12135550106",
      documentId: null,
    },
    meta: {
      lastUpdatedAt: new Date("2026-11-30T18:00:00Z"),
      isStale: false,
      staleDays: null,
      missingFlags: { dnrOrProxyEmpty: false, insuranceEmpty: false },
    },
    ...change,
  };
}

const print = (card: EmergencyCard, photo = true) =>
  renderCardPdf(card, {
    timeZone: "America/Denver",
    photo: photo ? { data: PNG, format: "png" } : null,
  }).then(readPdf);

describe("the printed card (golden data)", () => {
  it("puts identity, allergies, directives and medications on page 1, in that order", async () => {
    const pages = await print(fixture());
    expect(pages).toHaveLength(2);
    const [one, two] = pages.map((page) => page.text);
    const order = positions(one, [
      "Margaret Ellis",
      "Born March 4, 1948 · Age 78",
      "Address: 12 Elm St, Springfield",
      "Blood type: O+",
      "Language: English",
      "ALLERGIES — TELL STAFF FIRST",
      "Penicillin — SEVERE — Hives",
      "Directives",
      "DNR on file: YES",
      "Health care proxy: Sarah Ellis · (213) 555-0106",
      "Medications (3)",
      "Medicine1 10 mg Every morning Blood pressure",
      "Medicine3",
    ]);
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The fridge page holds only those four: the rest starts on page 2.
    expect(one).not.toContain("Conditions");
    expect(two).toMatch(/^Conditions /);
    const rest = positions(two, [
      "Conditions",
      "Type 2 diabetes",
      "Doctors",
      "Dr. Patel · Primary doctor · Cardiology",
      "Office: (213) 555-0101",
      "After hours: (213) 555-0102",
      "Insurance",
      "Member ID: 1EG4-TE5-MK72",
      "Pharmacy & Hospital",
      "Pharmacy: Main St Pharmacy · (213) 555-0104",
      "Preferred hospital: St. Mary's",
      "Emergency contacts — call in order",
      "1. Sarah (daughter) · (213) 555-0106",
      "2. David (son) · (213) 555-0107",
    ]);
    expect(rest.every((at) => at >= 0)).toBe(true);
    expect(rest).toEqual([...rest].sort((a, b) => a - b));
  });

  it("has the footer, the date in the parent's zone, on every page", async () => {
    const pages = await print(
      fixture({ medications: Array.from({ length: 40 }, (_, i) => med(i)) }),
    );
    expect(pages.length).toBeGreaterThanOrEqual(3);
    // The last two lines of every page, below everything else on it.
    pages.forEach((page, index) => {
      expect(page.lines.slice(-2)).toEqual([
        FOOTER,
        `Margaret Ellis · Page ${index + 1} of ${pages.length}`,
      ]);
    });
  });

  it("runs a long medication list onto page 2 instead of shrinking the type", async () => {
    const meds = Array.from({ length: 40 }, (_, i) => med(i + 1));
    const pages = await print(fixture({ medications: meds }));
    const texts = pages.map((page) => page.text);
    const pageOf = (name: string) => texts.findIndex((text) => text.includes(`${name} 10 mg`));
    expect(pageOf("Medicine1")).toBe(0);
    expect(pageOf("Medicine40")).toBeGreaterThan(0);
    // The list carries straight on: page 2 opens with the next medication, not a gap.
    const last = pageOf("Medicine40");
    for (let page = 1; page <= last; page += 1) expect(texts[page]).toMatch(/Medicine\d+ 10 mg/);
    // Every medication is printed, once, whole.
    const all = texts.join(" ");
    for (const { name } of meds) expect(all.split(`${name} 10 mg Every morning`)).toHaveLength(2);
    // Conditions still start on a fresh page after the list ends.
    expect(texts[last]).not.toContain("Conditions");
    expect(texts[last + 1]).toMatch(/^Conditions /);
    // Nothing anywhere is drawn under 14pt — in the PDF itself and in the document spec.
    const sizes = pages.flatMap((page) => page.fontSizes);
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(MIN_PT);
    for (const style of Object.values(PDF_STYLES))
      if ("fontSize" in style) expect(style.fontSize).toBeGreaterThanOrEqual(MIN_PT);
  });

  it("prints the same type size for 3 medications as for 40", async () => {
    const short = (await print(fixture())).flatMap((page) => page.fontSizes);
    const long = (
      await print(fixture({ medications: Array.from({ length: 40 }, (_, i) => med(i)) }))
    ).flatMap((page) => page.fontSizes);
    expect(new Set(long)).toEqual(new Set(short));
  });

  it("says 'No regular medications' when that is set, instead of an empty list", async () => {
    const base = fixture();
    const [one] = await print(
      fixture({ medications: [], profile: { ...base.profile, noRegularMeds: true } }),
    );
    expect(one.text).toContain("Medications (0) No regular medications");
    expect(one.text).not.toContain("No medications recorded");
    const [empty] = await print(fixture({ medications: [] }));
    expect(empty.text).toContain("No medications recorded");
  });

  it("states what is missing rather than leaving it blank", async () => {
    const base = fixture();
    const pages = await print(
      fixture({
        allergies: [],
        directives: { dnrStatus: "unknown", proxyName: null, proxyPhone: null, documentId: "x" },
        profile: { ...base.profile, homeAddress: null, bloodType: null },
        meta: { ...base.meta, lastUpdatedAt: null },
      }),
      false,
    );
    const one = pages[0].text;
    expect(one).toContain("Address: Not recorded");
    expect(one).toContain("ALLERGIES — TELL STAFF FIRST No allergies recorded");
    expect(one).toContain("DNR on file: Not recorded — ask the family");
    expect(one).toContain("A signed directive is on file with the family.");
    expect(one).toContain("Last updated not recorded · Not a medical device.");
  });

  it("is black on white only", () => {
    const colors = Object.values(PDF_STYLES).flatMap((style) =>
      Object.entries(style)
        .filter(([key]) => /color|^border$/i.test(key))
        .map(([, value]) => String(value)),
    );
    expect(colors.length).toBeGreaterThan(3);
    for (const color of colors) expect(color).toMatch(/(^|\s)(black|white)$/);
  });
});

describe("file names", () => {
  it("are plain letters and dashes", () => {
    expect(fileSlug("Margaret  Ellis")).toBe("margaret-ellis");
    expect(fileSlug('José "Pepe" O’Neil')).toBe("jose-pepe-oneil");
    expect(fileSlug("王")).toBe("card");
  });
});

// ── The routes, against the database ────────────────────────────────────────────────────────────

const ctx = <T,>(params: T) => ({ params: Promise.resolve(params) }) as never;
const get = (route: (request: Request, context: never) => Promise<Response>, id: string) =>
  route(new Request("http://localhost/x"), ctx({ id }));

async function account(name = "Sarah") {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName: name })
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
  const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, id));
  return { id, circleId: circle.id, sarah };
}

async function join(circleId: string, role: "viewer" | "admin") {
  const who = await account(role === "viewer" ? "David" : "Ann");
  await db.insert(s.memberships).values({ circleId, userId: who.user.id, role, status: "active" });
  return who;
}

async function exportsLogged(parentId: string, action: string) {
  const rows = await db.select().from(s.auditLog).where(eq(s.auditLog.parentId, parentId));
  return rows.filter((row) => row.action === action);
}

describe("GET /parents/:id/export.pdf", () => {
  it("counts each export as export_downloaded, and nothing about it", async () => {
    const f = await family();
    const umami = recordUmami();
    try {
      expect((await get(pdfRoute, f.id)).status).toBe(200);
      expect((await get(jsonRoute, f.id)).status).toBe(200);
      expect(umami.names()).toEqual(["export_downloaded", "export_downloaded"]);
      expect(JSON.stringify(umami.payloads)).not.toMatch(/Margaret|Ellis|data/);
    } finally {
      umami.stop();
    }
  });

  it("prints the card for any member, Viewers included, and logs it", async () => {
    const f = await family();
    await db
      .insert(s.medications)
      .values({ parentId: f.id, name: "Lisinopril", dose: "10 mg", schedule: "Morning" });
    const viewer = await join(f.circleId, "viewer");
    const response = await get(pdfRoute, f.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(
      'inline; filename="margaret-ellis-emergency-card.pdf"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    const [one] = readPdf(Buffer.from(await response.arrayBuffer()));
    expect(one.text).toContain("Margaret Ellis");
    expect(one.text).toContain("Lisinopril 10 mg Morning");
    expect(await exportsLogged(f.id, "export.pdf")).toMatchObject([
      { actorUserId: viewer.user.id },
    ]);
  });

  it("refuses anyone outside the family, and anyone signed out", async () => {
    const f = await family();
    await account("Stranger");
    expect((await get(pdfRoute, f.id)).status).toBe(403);
    jar.clear();
    expect((await get(pdfRoute, f.id)).status).toBe(401);
  });

  it("prints the photo when it can, and still prints the card when it can't", async () => {
    const f = await family();
    const key = `parents/${f.id}/photo-${randomUUID()}`;
    const [doc] = await db
      .insert(s.documents)
      .values({
        parentId: f.id,
        title: "Photo",
        kind: "photo",
        storageKey: key,
        contentType: "image/png",
        sizeBytes: PNG.length,
      })
      .returning();
    await db.update(s.parents).set({ photoDocumentId: doc.id }).where(eq(s.parents.id, f.id));
    await localStorage.write(key, PNG, "image/png");
    const good = Buffer.from(await (await get(pdfRoute, f.id)).arrayBuffer());
    expect(good.toString("latin1")).toMatch(/\/Subtype \/Image/);

    await localStorage.write(key, new Uint8Array(10).fill(1), "image/png");
    const broken = await get(pdfRoute, f.id);
    expect(broken.status).toBe(200);
    const bytes = Buffer.from(await broken.arrayBuffer());
    expect(bytes.toString("latin1")).not.toMatch(/\/Subtype \/Image/);
    expect(readPdf(bytes)[0].text).toContain("Margaret Ellis");
  });
});

/** Every key, at every depth. */
function keysOf(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => keysOf(item, into));
  else if (value && typeof value === "object")
    for (const [key, inner] of Object.entries(value)) {
      into.push(key);
      keysOf(inner, into);
    }
  return into;
}

describe("GET /parents/:id/export.json", () => {
  it("is the whole record in one file, with no hash anywhere", async () => {
    const f = await family();
    const viewer = await join(f.circleId, "viewer");
    // The senior's personal link, an invite, a share link and a morning text: all keep hashes.
    await db
      .update(s.memberships)
      .set({ linkTokenHash: `link-${randomUUID()}` })
      .where(and(eq(s.memberships.circleId, f.circleId), eq(s.memberships.role, "senior")));
    await db.insert(s.memberships).values({
      circleId: f.circleId,
      role: "viewer",
      invitedName: "Ann",
      inviteTokenHash: `invite-${randomUUID()}`,
    });
    f.sarah.as();
    await linksRoute.POST(
      new Request("http://localhost/x", { method: "POST", body: "{}" }),
      ctx({ id: f.id }),
    );
    const [checkin] = await db
      .insert(s.checkins)
      .values({
        parentId: f.id,
        localDate: "2026-12-01",
        status: "missed",
        dueAt: new Date(),
        graceEndsAt: new Date(),
        promptTokenHash: `prompt-${randomUUID()}`,
      })
      .returning();
    await db
      .insert(s.alerts)
      .values({ checkinId: checkin.id, channel: "email", recipientName: "Sarah" });
    await db.insert(s.medications).values([
      { parentId: f.id, name: "Lisinopril", dose: "10 mg", schedule: "Morning" },
      { parentId: f.id, name: "Warfarin", dose: "5 mg", schedule: "Night", active: false },
    ]);
    const key = `parents/${f.id}/doc-${randomUUID()}`;
    await db.insert(s.documents).values({
      parentId: f.id,
      title: "Living will",
      kind: "advance_directive",
      storageKey: key,
      contentType: "application/pdf",
      sizeBytes: 3,
    });

    const response = await get(jsonRoute, f.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="margaret-ellis-nextofkin-export.json"',
    );
    const text = await response.text();
    const data = JSON.parse(text);

    // Deep scan: no key that is, or ends in, a hash. And no hash value hiding under another name.
    expect(keysOf(data).filter((k) => /hash/i.test(k))).toEqual([]);
    const hashes = [
      ...(await db
        .select({ h: s.shareLinks.tokenHash })
        .from(s.shareLinks)
        .where(eq(s.shareLinks.parentId, f.id))),
      ...(await db
        .select({ h: s.memberships.linkTokenHash })
        .from(s.memberships)
        .where(eq(s.memberships.circleId, f.circleId))),
      ...(await db
        .select({ h: s.memberships.inviteTokenHash })
        .from(s.memberships)
        .where(eq(s.memberships.circleId, f.circleId))),
      { h: checkin.promptTokenHash },
    ]
      .map((row) => row.h)
      .filter((h): h is string => Boolean(h));
    expect(hashes).toHaveLength(4);
    for (const hash of hashes) expect(text).not.toContain(hash);
    // Where the file sits is only inside its signed link, never a field of its own.
    expect(keysOf(data)).not.toContain("storageKey");

    expect(data.parent).toMatchObject({ id: f.id, fullName: "Margaret Ellis" });
    expect(data.circle.id).toBe(f.circleId);
    expect(data.memberships.map((m: { role: string }) => m.role).sort()).toEqual([
      "admin",
      "senior",
      "viewer",
      "viewer",
    ]);
    expect(
      data.memberships.find((m: { userId: string }) => m.userId === viewer.user.id),
    ).toMatchObject({
      name: "David",
      email: viewer.user.email,
    });
    // Stopped medications are in the export, though not on the card.
    expect(
      data.medications.map((m: { name: string; active: boolean }) => [m.name, m.active]).sort(),
    ).toEqual([
      ["Lisinopril", true],
      ["Warfarin", false],
    ]);
    expect(data.documents).toHaveLength(1);
    expect(data.documents[0]).toMatchObject({ title: "Living will", kind: "advance_directive" });
    expect(data.documents[0].downloadUrl).toMatch(/^\/api\/dev\/storage\/.+\?expires=\d+&sig=/);
    expect(data.notes.documents).toMatch(/stops working at .+15 minutes after this export/);
    expect(data.checkins).toHaveLength(1);
    expect(data.alerts).toMatchObject([{ checkinId: checkin.id, channel: "email" }]);
    expect(data.shareLinks).toHaveLength(1);
    expect(Object.keys(data.shareLinks[0]).sort()).toEqual([
      "createdAt",
      "createdByUserId",
      "expiresAt",
      "id",
      "revokedAt",
    ]);
    for (const list of [
      "conditions",
      "allergies",
      "doctors",
      "insurance",
      "emergencyContacts",
      "removalRequests",
      "notificationPreferences",
    ])
      expect(Array.isArray(data[list])).toBe(true);
    expect(data.auditLog.map((row: { action: string }) => row.action)).toContain("share.created");
    expect(await exportsLogged(f.id, "export.json")).toMatchObject([
      { actorUserId: f.sarah.user.id },
    ]);
  });

  it("is for Admins only", async () => {
    const f = await family();
    await join(f.circleId, "viewer");
    expect((await get(jsonRoute, f.id)).status).toBe(403);
    await account("Stranger");
    expect((await get(jsonRoute, f.id)).status).toBe(403);
    jar.clear();
    expect((await get(jsonRoute, f.id)).status).toBe(401);
  });

  it("drops hash keys at any depth", () => {
    const when = new Date();
    expect(
      withoutHashes({
        a: 1,
        tokenHash: "x",
        list: [{ token_hash: "y", b: when }],
        deep: { linkHash: 1, ok: null },
      }),
    ).toEqual({ a: 1, list: [{ b: when }], deep: { ok: null } });
  });
});
