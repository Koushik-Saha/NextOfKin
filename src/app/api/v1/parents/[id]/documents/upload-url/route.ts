import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { uploadUrlSchema } from "@/lib/validation/documents";
import { createUpload } from "@/server/documents";

/** Step one of two: a 10-minute signed PUT, after the type and size are checked. Admins only. */
export const POST = guarded(
  async (
    request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/documents/upload-url">,
  ) => {
    const { id } = await params;
    await requireMembership(id, "admin");
    const upload = await createUpload(id, await readBody(request, uploadUrlSchema));
    return Response.json(upload, { headers: { "Cache-Control": "no-store" } });
  },
);
