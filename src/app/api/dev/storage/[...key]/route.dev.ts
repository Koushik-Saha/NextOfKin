import { MAX_FILE_BYTES } from "@/lib/validation/documents";
import { localStorage } from "@/lib/storage";

// Development and tests only (route.dev.ts is not part of production builds): stands in for S3.

type Context = { params: Promise<{ key: string[] }> };

export async function PUT(request: Request, { params }: Context) {
  const key = (await params).key.join("/");
  const { searchParams } = new URL(request.url);
  if (!localStorage.verify("PUT", key, searchParams.get("expires"), searchParams.get("sig"))) {
    return new Response(null, { status: 403 });
  }
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength === 0 || body.byteLength > MAX_FILE_BYTES)
    return new Response(null, { status: 413 });
  await localStorage.write(
    key,
    body,
    request.headers.get("content-type") ?? "application/octet-stream",
  );
  return new Response(null, { status: 200 });
}

export async function GET(request: Request, { params }: Context) {
  const key = (await params).key.join("/");
  const { searchParams } = new URL(request.url);
  if (!localStorage.verify("GET", key, searchParams.get("expires"), searchParams.get("sig"))) {
    return new Response(null, { status: 403 });
  }
  const file = await localStorage.read(key).catch(() => null);
  if (!file) return new Response(null, { status: 404 });
  return new Response(file.body, {
    headers: { "Content-Type": file.contentType, "Cache-Control": "private, no-store" },
  });
}
