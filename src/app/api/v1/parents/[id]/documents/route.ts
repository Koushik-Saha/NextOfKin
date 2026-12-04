import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { documentSchema } from "@/lib/validation/documents";
import { listDocuments, saveDocument } from "@/server/documents";

type Context = RouteContext<"/api/v1/parents/[id]/documents">;
const headers = { "Cache-Control": "no-store" };

/** S11: every document, newest first, each with its own fresh 15-minute signed URL. */
export const GET = guarded(async (_request: Request, { params }: Context) => {
  const { id } = await params;
  await requireMembership(id, "viewer");
  return Response.json(await listDocuments(id), { headers });
});

/** Step two of two: the file is in storage, so the document is created. Admins only. */
export const POST = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  const { user } = await requireMembership(id, "admin");
  const documentId = await saveDocument(id, user, await readBody(request, documentSchema));
  return Response.json({ id: documentId }, { status: 201, headers });
});
