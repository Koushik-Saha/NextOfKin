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

/**
 * Uploads a photo straight to storage, reporting progress, and returns its document id. The parent
 * only points to it after this succeeds.
 */
export async function uploadPhoto(
  parentId: string,
  file: File,
  kind: "photo" | "insurance",
  title: string,
  onProgress: (percent: number) => void,
): Promise<string> {
  const started = await send<{
    documentId: string;
    upload: { url: string; headers: Record<string, string> };
  }>(`/api/v1/parents/${parentId}/documents`, "POST", {
    kind,
    title,
    contentType: file.type,
    sizeBytes: file.size,
  });
  if (!started.ok)
    throw new Error(started.fields ? Object.values(started.fields)[0] : started.problem);
  const { documentId, upload } = started.data;
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", upload.url);
    for (const [name, value] of Object.entries(upload.headers))
      request.setRequestHeader(name, value);
    request.upload.onprogress = (event) =>
      event.lengthComputable && onProgress((event.loaded / event.total) * 100);
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error("upload failed")));
    request.onerror = () => reject(new Error("upload failed"));
    request.send(file);
  });
  return documentId;
}
