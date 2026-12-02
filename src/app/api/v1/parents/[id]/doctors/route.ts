import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { listOf, doctorSchema } from "@/lib/validation/parent";
import { saveDoctors } from "@/server/parents";

/** Saves the whole list: rows with an id change, new rows are added, rows left out are removed. */
export const PUT = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/doctors">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    await saveDoctors(id, user, await readBody(request, listOf(doctorSchema)));
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  },
);
