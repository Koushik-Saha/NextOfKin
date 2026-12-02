import { mkdir, stat, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { keyedHash, safeEqual } from "@/lib/auth/crypto";

// Files never pass through the app: the browser uploads to, and reads from, short-lived signed URLs.
// For local work and tests, STORAGE_LOCAL_DIR stands in for S3. It is never honored in production.

const URL_SECONDS = 300;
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

function localUrl(method: "PUT" | "GET", key: string): string {
  const expires = Date.now() + URL_SECONDS * 1000;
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
  return { url: await getSignedUrl(client, command, { expiresIn: URL_SECONDS }), headers };
}

export async function createDownloadUrl(key: string): Promise<string> {
  checkKey(key);
  if (localDir()) return localUrl("GET", key);
  const { client, bucket } = s3();
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
    expiresIn: URL_SECONDS,
  });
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
