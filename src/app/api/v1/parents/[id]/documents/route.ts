import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { uploadSchema } from "@/lib/validation/parent";
import { startUpload } from "@/server/documents";

/** Returns a short-lived URL to put the file to. Link the document only after the upload succeeds. */
export const POST = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/documents">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    const started = await startUpload(id, user, await readBody(request, uploadSchema));
    return Response.json(started, { status: 201, headers: { "Cache-Control": "no-store" } });
  },
);
