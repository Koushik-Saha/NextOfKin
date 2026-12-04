import { expect } from "vitest";
import { POST as saveRoute } from "@/app/api/v1/parents/[id]/documents/route";
import { POST as uploadUrlRoute } from "@/app/api/v1/parents/[id]/documents/upload-url/route";
import { PUT as devStoragePut } from "@/app/api/dev/storage/[...key]/route.dev";

// The Step 9 upload, as the browser does it: ask for a link, put the file, then save the document.
// Calls the routes directly, as whoever is signed in through the cookie jar.

const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });

type File = { kind: string; label: string; contentType?: string; sizeBytes?: number };

/** Step one: the signed PUT link. */
export async function askToUpload(parentId: string, file: File) {
  return uploadUrlRoute(
    post({ contentType: "image/jpeg", sizeBytes: 3, ...file }),
    ctx({ id: parentId }),
  );
}

/** Step two: the browser puts the bytes to the link (the local stand-in for S3). */
export async function putBytes(uploadUrl: string, bytes = 3, contentType = "image/jpeg") {
  const { pathname, search } = new URL(uploadUrl, "http://localhost");
  return devStoragePut(
    new Request(`http://localhost${pathname}${search}`, {
      method: "PUT",
      body: new Uint8Array(bytes).fill(1),
      headers: { "content-type": contentType },
    }),
    ctx({ key: pathname.replace("/api/dev/storage/", "").split("/") }),
  );
}

/** Step three: the document, from the key the first step gave. */
export async function saveDocument(parentId: string, body: unknown) {
  return saveRoute(post(body), ctx({ id: parentId }));
}

/** All three steps; returns the new document's id. */
export async function upload(parentId: string, file: File): Promise<string> {
  const asked = await askToUpload(parentId, file);
  expect(asked.status, JSON.stringify(await asked.clone().json())).toBe(200);
  const { uploadUrl, fileUrl } = (await asked.json()) as { uploadUrl: string; fileUrl: string };
  expect((await putBytes(uploadUrl, file.sizeBytes ?? 3, file.contentType)).status).toBe(200);
  const saved = await saveDocument(parentId, { kind: file.kind, label: file.label, fileUrl });
  expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(201);
  return ((await saved.json()) as { id: string }).id;
}
