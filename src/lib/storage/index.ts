import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { keyedHash, safeEqual } from "@/lib/auth/crypto";

// Files never pass through the app: the browser uploads to, and reads from, short-lived signed URLs.
// For local work and tests, STORAGE_LOCAL_DIR stands in for S3. It is never honored in production.

/** Spec §4 (Step 9): an upload link lasts 10 minutes, a read link 15. */
export const UPLOAD_SECONDS = 600;
export const DOWNLOAD_SECONDS = 900;
const KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;

export type Upload = { url: string; headers: Record<string, string> };

function localDir(): string | null {
  const dir = process.env.STORAGE_LOCAL_DIR;
  return dir && process.env.NODE_ENV !== "production" ? dir : null;
}

function s3(): { client: S3Client; bucket: string } {
  const { S3_BUCKET, S3_REGION } = process.env;
  if (!S3_BUCKET || !S3_REGION) throw new Error("S3_BUCKET and S3_REGION must be set");
  return { client: new S3Client({ region: S3_REGION }), bucket: S3_BUCKET };
}

function checkKey(key: string): string {
  if (!KEY.test(key)) throw new Error("Invalid storage key");
  return key;
}

const localSignature = (method: string, key: string, expires: number) =>
  keyedHash("SESSION_SECRET", "local-storage", `${method}:${key}:${expires}`);

function localUrl(method: "PUT" | "GET", key: string, seconds?: number): string {
  const expires =
    Date.now() + (seconds ?? (method === "PUT" ? UPLOAD_SECONDS : DOWNLOAD_SECONDS)) * 1000;
  return `/api/dev/storage/${key}?expires=${expires}&sig=${localSignature(method, key, expires)}`;
}

export async function createUploadUrl(
  key: string,
  contentType: string,
  sizeBytes: number,
): Promise<Upload> {
  checkKey(key);
  const headers = { "Content-Type": contentType };
  if (localDir()) return { url: localUrl("PUT", key), headers };
  const { client, bucket } = s3();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: sizeBytes,
  });
  return { url: await getSignedUrl(client, command, { expiresIn: UPLOAD_SECONDS }), headers };
}

/**
 * A signed read link: 15 minutes unless told otherwise (an emailed export lasts longer). With a
 * file name, the browser saves the file under that name instead of opening it.
 */
export async function createDownloadUrl(
  key: string,
  { seconds = DOWNLOAD_SECONDS, fileName }: { seconds?: number; fileName?: string } = {},
): Promise<string> {
  checkKey(key);
  if (localDir()) return localUrl("GET", key, seconds);
  const { client, bucket } = s3();
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentDisposition: fileName ? `attachment; filename="${fileName}"` : undefined,
  });
  return getSignedUrl(client, command, { expiresIn: seconds });
}

/** A file the server makes itself (an export too big to wait for). Never one from a browser. */
export async function writeObject(key: string, body: Uint8Array, contentType: string) {
  checkKey(key);
  if (localDir()) return localStorage.write(key, body, contentType);
  const { client, bucket } = s3();
  await client.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  );
}

/** Whether the upload really happened, so a document is only linked once its file exists. */
export async function objectExists(key: string): Promise<boolean> {
  checkKey(key);
  const dir = localDir();
  if (dir)
    return stat(path.join(dir, key)).then(
      () => true,
      () => false,
    );
  const { client, bucket } = s3();
  return client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).then(
    () => true,
    () => false,
  );
}

/**
 * What storage itself says about an uploaded file: its type and size, not what the browser
 * claimed when asking to upload. null when there is no such file.
 */
export async function objectInfo(
  key: string,
): Promise<{ contentType: string; sizeBytes: number } | null> {
  checkKey(key);
  const dir = localDir();
  if (dir) {
    const file = path.join(dir, key);
    try {
      const [info, contentType] = await Promise.all([stat(file), readFile(`${file}.type`, "utf8")]);
      return { contentType, sizeBytes: info.size };
    } catch {
      return null;
    }
  }
  const { client, bucket } = s3();
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { contentType: head.ContentType ?? "", sizeBytes: head.ContentLength ?? 0 };
  } catch {
    return null;
  }
}

/**
 * The file's bytes, for the few things the server itself must draw (the photo on the printed
 * card). Everything a person opens still goes through a signed URL. null when there is no file.
 */
export async function readObject(
  key: string,
): Promise<{ body: Uint8Array; contentType: string } | null> {
  checkKey(key);
  const dir = localDir();
  if (dir) {
    const file = path.join(dir, key);
    try {
      const [body, contentType] = await Promise.all([
        readFile(file),
        readFile(`${file}.type`, "utf8"),
      ]);
      return { body, contentType };
    } catch {
      return null;
    }
  }
  const { client, bucket } = s3();
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!object.Body) return null;
    return {
      body: await object.Body.transformToByteArray(),
      contentType: object.ContentType ?? "",
    };
  } catch {
    return null;
  }
}

/** Removes the file for good. Removing one that is already gone is not an error. */
export async function deleteObject(key: string): Promise<void> {
  checkKey(key);
  const dir = localDir();
  if (dir) {
    const file = path.join(dir, key);
    await rm(file, { force: true });
    await rm(`${file}.type`, { force: true });
    return;
  }
  const { client, bucket } = s3();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/**
 * Removes every file under a folder ("parents/<id>/"), for the purge: uploads that never became a
 * document and emailed exports are there too. Running it again finds nothing and does nothing.
 */
export async function deletePrefix(prefix: string): Promise<void> {
  if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*\/$/.test(prefix)) throw new Error("Invalid storage prefix");
  const dir = localDir();
  if (dir) {
    await rm(path.join(dir, prefix), { recursive: true, force: true });
    return;
  }
  const { client, bucket } = s3();
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
    );
    const keys = (page.Contents ?? []).flatMap((item) => (item.Key ? [{ Key: item.Key }] : []));
    if (keys.length)
      await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys } }));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

/** The local stand-in for S3's signed URLs. Used only by the development-only storage route. */
export const localStorage = {
  dir: localDir,
  verify(method: "PUT" | "GET", key: string, expires: string | null, sig: string | null): boolean {
    if (!localDir() || !KEY.test(key) || !expires || !sig || Number(expires) < Date.now())
      return false;
    return safeEqual(sig, localSignature(method, key, Number(expires)));
  },
  async write(key: string, body: Uint8Array, contentType: string) {
    const file = path.join(localDir()!, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
    await writeFile(`${file}.type`, contentType);
  },
  async read(key: string) {
    const file = path.join(localDir()!, key);
    return { body: await readFile(file), contentType: await readFile(`${file}.type`, "utf8") };
  },
};
