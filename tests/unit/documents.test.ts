import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoute } from "@/app/api/v1/parents/route";
import { GET as listRoute } from "@/app/api/v1/parents/[id]/documents/route";
import { GET as openRoute } from "@/app/api/v1/parents/[id]/documents/[documentId]/route";
import { PUT as putInsurance } from "@/app/api/v1/parents/[id]/insurance/route";
import { DELETE as deleteRoute } from "@/app/api/v1/documents/[documentId]/route";
import { GET as devStorageGet } from "@/app/api/dev/storage/[...key]/route.dev";
import * as s from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createDownloadUrl, createUploadUrl, deleteObject, objectInfo } from "@/lib/storage";
import { FILE_MESSAGES, fileProblem, MAX_FILE_BYTES } from "@/lib/validation/documents";
import { getEmergencyCard } from "@/server/emergency-card";
import { jar } from "../support/cookie-jar";
import { askToUpload, putBytes, saveDocument, upload } from "../support/uploads";

vi.mock("next/headers", () => ({ cookies: async () => jar }));

const db = getDb();
const MINUTE = 60_000;

beforeEach(() => jar.clear());
afterEach(() => vi.useRealTimers());

const json = (method: string, body?: unknown) =>
  new Request("http://localhost/x", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });

async function signIn() {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${randomUUID()}@example.com`, displayName: "Sarah" })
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

async function addViewer(parentId: string) {
  const viewer = await signIn();
  const [circle] = await db.select().from(s.circles).where(eq(s.circles.parentId, parentId));
  await db
    .insert(s.memberships)
    .values({ circleId: circle.id, userId: viewer.id, role: "viewer", status: "active" });
}

const remove = (documentId: string) => deleteRoute(json("DELETE"), ctx({ documentId }));
const list = async (id: string) => {
  const response = await listRoute(json("GET"), ctx({ id }));
  expect(response.status).toBe(200);
  return (await response.json()) as {
    id: string;
    kind: string;
    label: string;
    url: string;
    linkedFromCard: boolean;
  }[];
};
const keyOf = async (documentId: string) =>
  (await db.select().from(s.documents).where(eq(s.documents.id, documentId)))[0]?.storageKey;

describe("upload-url checks the file before anything is sent", () => {
  it.each([
    ["a zip file", { contentType: "application/zip" }, FILE_MESSAGES.type],
    ["a Word file", { contentType: "application/msword" }, FILE_MESSAGES.type],
    [
      "over 15 MB",
      { contentType: "application/pdf", sizeBytes: MAX_FILE_BYTES + 1 },
      FILE_MESSAGES.size,
    ],
    ["an empty file", { sizeBytes: 0 }, FILE_MESSAGES.empty],
    [
      "a PDF in a photo slot",
      { kind: "photo", contentType: "application/pdf" },
      FILE_MESSAGES.photoType,
    ],
  ])("refuses %s with the words people read", async (_what, file, message) => {
    await signIn();
    const id = await create();
    const response = await askToUpload(id, { kind: "other", label: "Letter", ...file });
    expect(response.status).toBe(422);
    expect((await response.json()).fields).toEqual({ file: message });
  });

  it("takes photos and PDFs up to exactly 15 MB, for every kind on the screen", async () => {
    await signIn();
    const id = await create();
    for (const kind of ["insurance", "id", "advance_directive", "other"])
      for (const contentType of [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/heic",
        "application/pdf",
      ])
        expect(
          (await askToUpload(id, { kind, label: "X", contentType, sizeBytes: MAX_FILE_BYTES }))
            .status,
          `${kind} ${contentType}`,
        ).toBe(200);
  });

  it("asks for a name and a known kind", async () => {
    await signIn();
    const id = await create();
    const noName = await askToUpload(id, { kind: "other", label: " " });
    expect((await noName.json()).fields.label).toBe(
      "Please give this document a name, like Insurance card.",
    );
    const badKind = await askToUpload(id, { kind: "selfie", label: "X" });
    expect((await badKind.json()).fields.kind).toBe("Please choose what kind of document this is.");
  });

  it("answers with a 10-minute signed PUT and the storage key, never a public address", async () => {
    await signIn();
    const id = await create();
    const asked = await (await askToUpload(id, { kind: "insurance", label: "Card" })).json();
    expect(asked.fileUrl).toMatch(new RegExp(`^parents/${id}/[0-9a-f-]{36}$`));
    const url = new URL(asked.uploadUrl, "http://localhost");
    expect(url.searchParams.get("sig")).toBeTruthy();
    const expires = Number(url.searchParams.get("expires"));
    expect(Math.abs(expires - (Date.now() + 10 * MINUTE))).toBeLessThan(5000);
    expect(await db.select().from(s.documents).where(eq(s.documents.parentId, id))).toEqual([]);
  });
});

describe("saving the document checks the file again, as storage reports it", () => {
  it("refuses a file whose real type is not allowed, and removes it", async () => {
    await signIn();
    const id = await create();
    const asked = await (await askToUpload(id, { kind: "other", label: "Scan" })).json();
    await putBytes(asked.uploadUrl, 3, "application/zip");
    const saved = await saveDocument(id, { kind: "other", label: "Scan", fileUrl: asked.fileUrl });
    expect(saved.status).toBe(422);
    expect((await saved.json()).fields).toEqual({ file: FILE_MESSAGES.type });
    expect(await objectInfo(asked.fileUrl)).toBeNull();
    expect(await db.select().from(s.documents).where(eq(s.documents.parentId, id))).toEqual([]);
  });

  it("refuses a PDF sent where a photo was asked for", async () => {
    await signIn();
    const id = await create();
    const asked = await (await askToUpload(id, { kind: "photo", label: "Photo" })).json();
    await putBytes(asked.uploadUrl, 3, "application/pdf");
    const saved = await saveDocument(id, { kind: "photo", label: "Photo", fileUrl: asked.fileUrl });
    expect((await saved.json()).fields).toEqual({ file: FILE_MESSAGES.photoType });
  });

  it("keeps the type and size storage reports, not what was claimed", async () => {
    await signIn();
    const id = await create();
    const asked = await (
      await askToUpload(id, {
        kind: "id",
        label: "Licence",
        contentType: "image/png",
        sizeBytes: 9,
      })
    ).json();
    await putBytes(asked.uploadUrl, 5, "image/jpeg");
    const saved = await saveDocument(id, { kind: "id", label: "Licence", fileUrl: asked.fileUrl });
    const { id: documentId } = await saved.json();
    const [row] = await db.select().from(s.documents).where(eq(s.documents.id, documentId));
    expect(row).toMatchObject({
      contentType: "image/jpeg",
      sizeBytes: 5,
      title: "Licence",
      kind: "id",
    });
  });

  it("will not save another family's file, a made-up key, or a key twice", async () => {
    await signIn();
    const theirs = await create();
    const asked = await (await askToUpload(theirs, { kind: "id", label: "Licence" })).json();
    await putBytes(asked.uploadUrl);
    const mine = await create();
    for (const fileUrl of [asked.fileUrl, "parents/../../etc", `parents/${mine}/not-a-key`]) {
      const saved = await saveDocument(mine, { kind: "id", label: "Licence", fileUrl });
      expect(saved.status, fileUrl).toBe(422);
    }
    const first = await (
      await saveDocument(theirs, { kind: "id", label: "L", fileUrl: asked.fileUrl })
    ).json();
    const again = await (
      await saveDocument(theirs, { kind: "id", label: "L", fileUrl: asked.fileUrl })
    ).json();
    expect(again.id).toBe(first.id);
    expect(
      await db.select().from(s.documents).where(eq(s.documents.parentId, theirs)),
    ).toHaveLength(1);
  });
});

describe("reading", () => {
  it("each document's URL is signed for 15 minutes, and stops working after", async () => {
    await signIn();
    const id = await create();
    await upload(id, { kind: "insurance", label: "Insurance card" });
    const [doc] = await list(id);
    const url = new URL(doc.url, "http://localhost");
    expect(url.pathname).toMatch(new RegExp(`^/api/dev/storage/parents/${id}/`));
    expect(url.searchParams.get("sig")).toBeTruthy();
    expect(
      Math.abs(Number(url.searchParams.get("expires")) - (Date.now() + 15 * MINUTE)),
    ).toBeLessThan(5000);

    const read = () =>
      devStorageGet(
        new Request(url),
        ctx({ key: url.pathname.replace("/api/dev/storage/", "").split("/") }),
      );
    expect((await read()).status).toBe(200);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 15 * MINUTE + 1000 });
    expect((await read()).status).toBe(403);
    vi.useRealTimers();

    // Opening it through the app always gives a fresh link.
    const opened = await openRoute(json("GET"), ctx({ id, documentId: doc.id }));
    expect(opened.status).toBe(302);
    expect(opened.headers.get("Location")).toMatch(/\?expires=\d+&sig=/);
  });

  it("with real S3, the links are S3-signed: 10 minutes to upload, 15 to read", async () => {
    const saved = { ...process.env };
    try {
      delete process.env.STORAGE_LOCAL_DIR;
      Object.assign(process.env, {
        S3_BUCKET: "nok-test-bucket",
        S3_REGION: "us-west-2",
        AWS_ACCESS_KEY_ID: "AKIATESTONLY",
        AWS_SECRET_ACCESS_KEY: "test-only-secret",
      });
      const put = new URL((await createUploadUrl("parents/p/doc", "image/png", 3)).url);
      expect(put.hostname).toContain("nok-test-bucket");
      expect(put.searchParams.get("X-Amz-Expires")).toBe("600");
      expect(put.searchParams.get("X-Amz-Signature")).toBeTruthy();
      const get = new URL(await createDownloadUrl("parents/p/doc"));
      expect(get.searchParams.get("X-Amz-Expires")).toBe("900");
      expect(get.searchParams.get("X-Amz-Signature")).toBeTruthy();
    } finally {
      process.env = saved;
    }
  });

  it("lists the four kinds newest first; photos stay with what they show", async () => {
    await signIn();
    const id = await create();
    await upload(id, { kind: "photo", label: "Photo" });
    await upload(id, { kind: "other", label: "Letter" });
    await upload(id, { kind: "insurance", label: "Insurance card" });
    expect((await list(id)).map((d) => d.label)).toEqual(["Insurance card", "Letter"]);
  });

  it("the newest advance directive is the one the card links to, and carries the badge", async () => {
    await signIn();
    const id = await create();
    await upload(id, {
      kind: "advance_directive",
      label: "Old directive",
      contentType: "application/pdf",
    });
    const newest = await upload(id, {
      kind: "advance_directive",
      label: "Directive",
      contentType: "application/pdf",
    });
    await db
      .update(s.documents)
      .set({ createdAt: new Date(Date.now() - 9 * MINUTE) })
      .where(and(eq(s.documents.parentId, id), eq(s.documents.title, "Old directive")));
    const docs = await list(id);
    expect(docs.filter((d) => d.linkedFromCard).map((d) => d.id)).toEqual([newest]);
    expect((await getEmergencyCard(id))!.directives.documentId).toBe(newest);
  });
});

describe("deleting", () => {
  it("removes the row and the file, and the card stops pointing at it", async () => {
    await signIn();
    const id = await create();
    const front = await upload(id, { kind: "insurance", label: "Insurance card" });
    await putInsurance(
      json("PUT", { kind: "medicare", planName: "Medicare", frontDocumentId: front }),
      ctx({ id }),
    );
    const key = (await keyOf(front))!;
    expect(await objectInfo(key)).not.toBeNull();

    expect((await remove(front)).status).toBe(204);
    expect(await keyOf(front)).toBeUndefined();
    expect(await objectInfo(key)).toBeNull();
    const [plan] = await db.select().from(s.insurance).where(eq(s.insurance.parentId, id));
    expect(plan.frontDocumentId).toBeNull();
    expect((await getEmergencyCard(id))!.insurance[0].frontPhotoUrl).toBeNull();
    const actions = await db
      .select({ action: s.auditLog.action })
      .from(s.auditLog)
      .where(and(eq(s.auditLog.parentId, id), eq(s.auditLog.action, "document.deleted")));
    expect(actions).toHaveLength(1);

    expect((await remove(front)).status).toBe(404);
    expect((await remove("not-an-id")).status).toBe(404);
  });

  it("with S3, deleting sends S3 the delete for that file (S3 stubbed)", async () => {
    const saved = { ...process.env };
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
    try {
      delete process.env.STORAGE_LOCAL_DIR;
      Object.assign(process.env, { S3_BUCKET: "nok-test-bucket", S3_REGION: "us-west-2" });
      await deleteObject("parents/p/doc");
      const command = send.mock.calls[0][0];
      expect(command).toBeInstanceOf(DeleteObjectCommand);
      expect(command.input).toEqual({ Bucket: "nok-test-bucket", Key: "parents/p/doc" });
    } finally {
      send.mockRestore();
      process.env = saved;
    }
  });
});

describe("who may do what", () => {
  it("a Viewer sees the list and opens files, but cannot upload or delete", async () => {
    await signIn();
    const id = await create();
    const doc = await upload(id, { kind: "insurance", label: "Insurance card" });
    await addViewer(id);

    expect(await list(id)).toHaveLength(1);
    expect((await openRoute(json("GET"), ctx({ id, documentId: doc }))).status).toBe(302);
    expect((await askToUpload(id, { kind: "other", label: "X" })).status).toBe(403);
    expect(
      (
        await saveDocument(id, {
          kind: "other",
          label: "X",
          fileUrl: `parents/${id}/${randomUUID()}`,
        })
      ).status,
    ).toBe(403);
    expect((await remove(doc)).status).toBe(403);
    expect(await keyOf(doc)).toBeTruthy();
  });

  it("a stranger gets 403 everywhere, and signed out is 401", async () => {
    await signIn();
    const id = await create();
    const doc = await upload(id, { kind: "insurance", label: "Insurance card" });
    await signIn();
    expect((await listRoute(json("GET"), ctx({ id }))).status).toBe(403);
    expect((await askToUpload(id, { kind: "other", label: "X" })).status).toBe(403);
    expect((await remove(doc)).status).toBe(403);
    jar.clear();
    expect((await listRoute(json("GET"), ctx({ id }))).status).toBe(401);
    expect((await remove(doc)).status).toBe(401);
    expect(await keyOf(doc)).toBeTruthy();
  });
});

describe("the file rules", () => {
  it("are the same in the browser and on the server", () => {
    expect(fileProblem("other", "application/pdf", 1)).toBeNull();
    expect(fileProblem("photo", "image/heic", MAX_FILE_BYTES)).toBeNull();
    expect(fileProblem("other", "text/html", 1)).toBe(FILE_MESSAGES.type);
    expect(fileProblem("other", "image/png", MAX_FILE_BYTES + 1)).toBe(FILE_MESSAGES.size);
  });
});
