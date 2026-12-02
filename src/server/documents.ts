import { auditLog, documents } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createUploadUrl } from "@/lib/storage";
import type { uploadSchema } from "@/lib/validation/parent";
import type { z } from "zod";

/**
 * Starts an upload: records the document and returns a short-lived URL the browser puts the file to.
 * The document is only linked anywhere after its file is confirmed to exist.
 */
export async function startUpload(
  parentId: string,
  actor: CurrentUser,
  file: z.output<typeof uploadSchema>,
) {
  const db = getDb();
  const id = crypto.randomUUID();
  const storageKey = `parents/${parentId}/${id}`;
  await db.insert(documents).values({
    id,
    parentId,
    title: file.title,
    kind: file.kind,
    storageKey,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    uploadedByUserId: actor.id,
  });
  await db
    .insert(auditLog)
    .values({ parentId, actorUserId: actor.id, action: "document.uploaded" });
  return {
    documentId: id,
    upload: await createUploadUrl(storageKey, file.contentType, file.sizeBytes),
  };
}
