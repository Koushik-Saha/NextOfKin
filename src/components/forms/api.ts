import { fileProblem, type UploadKind } from "@/lib/validation/documents";

/** Every save is an explicit request. Nothing is ever queued to send later (medical data rule). */
export type SaveResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; problem: "offline" | "failed" | "fields"; fields?: Record<string, string> };

export async function send<T = unknown>(
  url: string,
  method: string,
  body?: unknown,
): Promise<SaveResult<T>> {
  if (typeof navigator !== "undefined" && !navigator.onLine)
    return { ok: false, problem: "offline" };
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 422) {
      const { fields } = (await response.json()) as { fields: Record<string, string> };
      return { ok: false, problem: "fields", fields };
    }
    if (!response.ok) return { ok: false, problem: "failed" };
    const data = response.status === 204 ? null : ((await response.json()) as T);
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, problem: navigator.onLine ? "failed" : "offline" };
  }
}

export const SAVE_PROBLEMS = {
  offline:
    "You’re offline, so nothing was saved. Everything you typed is still here — try again once you’re connected.",
  failed: "We couldn’t save this just now. Everything you typed is still here — please try again.",
  fields: "Please check the highlighted fields.",
} as const;

/** A file that cannot be kept, with the words to show; trying again will not help. */
export class FileProblem extends Error {}

/** What to say when an upload fails: the file's own problem, or the given Retry message. */
export const uploadMessage = (error: unknown, retry: string) =>
  error instanceof FileProblem ? error.message : retry;

/**
 * The one uploader (Step 9, Spec §4): asks for a 10-minute signed PUT, sends the file straight to
 * storage with progress, then creates the document from what storage reports. Returns the document
 * id. Throws FileProblem for a file that can't be kept; anything else is worth a Retry.
 */
export async function uploadFile(
  parentId: string,
  file: File,
  kind: UploadKind,
  label: string,
  onProgress: (percent: number) => void,
): Promise<string> {
  const local = fileProblem(kind, file.type, file.size);
  if (local) throw new FileProblem(local);
  const started = await send<{
    uploadUrl: string;
    headers: Record<string, string>;
    fileUrl: string;
  }>(`/api/v1/parents/${parentId}/documents/upload-url`, "POST", {
    kind,
    label,
    contentType: file.type,
    sizeBytes: file.size,
  });
  if (!started.ok) {
    if (started.fields?.file) throw new FileProblem(started.fields.file);
    throw new Error(started.problem);
  }
  const { uploadUrl, headers, fileUrl } = started.data;
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) =>
      event.lengthComputable && onProgress((event.loaded / event.total) * 100);
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error("upload failed")));
    request.onerror = () => reject(new Error("upload failed"));
    request.send(file);
  });
  onProgress(100);
  const saved = await send<{ id: string }>(`/api/v1/parents/${parentId}/documents`, "POST", {
    kind,
    label,
    fileUrl,
  });
  if (!saved.ok) {
    if (saved.fields?.file) throw new FileProblem(saved.fields.file);
    throw new Error(saved.problem);
  }
  return saved.data.id;
}
