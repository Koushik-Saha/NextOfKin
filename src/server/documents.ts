import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import { documents, parents } from "@/db/schema";
import { FieldProblem } from "@/lib/auth/http";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createDownloadUrl, createUploadUrl, deleteObject, objectInfo } from "@/lib/storage";
import {
  DOCUMENT_KINDS,
  FILE_MESSAGES,
  fileProblem,
  type documentSchema,
  type uploadUrlSchema,
} from "@/lib/validation/documents";
import { audit, touchCard } from "./parents";

// Step 9 (Spec §4, Wires S11). Every file sits in the private bucket. Upload is two steps: the app
// hands out a 10-minute signed PUT, the browser sends the file straight to storage, and only then
// is a documents row created, from what storage itself reports about the file. Reads are 15-minute
// signed GETs, made fresh for each request.

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const keyFor = (parentId: string) => `parents/${parentId}/${crypto.randomUUID()}`;
const isKeyOf = (parentId: string, key: string) =>
  new RegExp(`^parents/${parentId}/${UUID}$`).test(key);

/** POST /parents/:id/documents/upload-url: where to put the file, and the key to report back. */
export async function createUpload(parentId: string, file: z.output<typeof uploadUrlSchema>) {
  const fileUrl = keyFor(parentId);
  const upload = await createUploadUrl(fileUrl, file.contentType, file.sizeBytes);
  return { uploadUrl: upload.url, headers: upload.headers, fileUrl };
}

/**
 * POST /parents/:id/documents. The file must be in storage under this parent's own key, and pass
 * the type and size rules again as storage reports them; a file that fails is removed.
 */
export async function saveDocument(
  parentId: string,
  actor: CurrentUser,
  input: z.output<typeof documentSchema>,
) {
  const db = getDb();
  if (!isKeyOf(parentId, input.fileUrl)) throw new FieldProblem({ file: FILE_MESSAGES.missing });

  // Sent twice (a retry after a lost answer) gives back the same document, not a second one.
  const [existing] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.parentId, parentId), eq(documents.storageKey, input.fileUrl)));
  if (existing) return existing.id;

  const info = await objectInfo(input.fileUrl);
  if (!info) throw new FieldProblem({ file: FILE_MESSAGES.missing });
  const problem = fileProblem(input.kind, info.contentType, info.sizeBytes);
  if (problem) {
    await deleteObject(input.fileUrl);
    throw new FieldProblem({ file: problem });
  }

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(documents)
      .values({
        parentId,
        title: input.label,
        kind: input.kind,
        storageKey: input.fileUrl,
        contentType: info.contentType,
        sizeBytes: info.sizeBytes,
        uploadedByUserId: actor.id,
      })
      .returning({ id: documents.id });
    await audit(tx, parentId, actor.id, "document.uploaded");
    return row.id;
  });
}

/**
 * GET /parents/:id/documents: the S11 list, newest first, each with a fresh signed URL. The
 * newest advance directive is the one the emergency card links to (decision D2).
 */
export async function listDocuments(parentId: string) {
  const db = getDb();
  const rows = await db
    .select({
      id: documents.id,
      kind: documents.kind,
      label: documents.title,
      contentType: documents.contentType,
      sizeBytes: documents.sizeBytes,
      createdAt: documents.createdAt,
      key: documents.storageKey,
    })
    .from(documents)
    .where(and(eq(documents.parentId, parentId), inArray(documents.kind, [...DOCUMENT_KINDS])))
    .orderBy(desc(documents.createdAt), desc(documents.id));
  const directive = rows.find((row) => row.kind === "advance_directive");
  return Promise.all(
    rows.map(async ({ key, ...row }) => ({
      ...row,
      kind: row.kind as (typeof DOCUMENT_KINDS)[number],
      url: await createDownloadUrl(key),
      linkedFromCard: row.id === directive?.id,
    })),
  );
}
export type DocumentView = Awaited<ReturnType<typeof listDocuments>>[number];

/** The S11 screen: the list, and the parent's calendar for its dates. null if no such parent. */
export async function getDocumentsScreen(parentId: string) {
  const [parent] = await getDb()
    .select({ timeZone: parents.seniorTimezone })
    .from(parents)
    .where(and(eq(parents.id, parentId), isNull(parents.deletedAt)));
  if (!parent) return null;
  return { timeZone: parent.timeZone, documents: await listDocuments(parentId) };
}

/** Whose document this is, so the caller can check membership before anything else. */
export async function documentParent(documentId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ parentId: documents.parentId })
    .from(documents)
    .where(eq(documents.id, documentId));
  return row?.parentId ?? null;
}

/**
 * DELETE /documents/:id: the row and its file both go. Anything that pointed at it (a plan's card
 * photo, the parent's photo, a bottle photo) is cleared by the database. The file is removed
 * before the row is committed, so a failed removal leaves both in place to try again.
 */
export async function removeDocument(parentId: string, actor: CurrentUser, documentId: string) {
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .delete(documents)
      .where(and(eq(documents.id, documentId), eq(documents.parentId, parentId)))
      .returning({ key: documents.storageKey, kind: documents.kind });
    if (!row) return false;
    await deleteObject(row.key);
    // What the card shows changed: its insurance photos, the directive link or the photo.
    if (row.kind !== "id" && row.kind !== "other") await touchCard(tx, parentId, actor.id);
    await audit(tx, parentId, actor.id, "document.deleted");
    return true;
  });
}
