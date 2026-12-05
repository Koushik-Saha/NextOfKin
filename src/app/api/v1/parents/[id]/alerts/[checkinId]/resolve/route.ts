import { z } from "zod";
import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { resolveSchema } from "@/lib/validation/alerts";
import { resolveAlert } from "@/server/escalation";

const headers = { "Cache-Control": "no-store" };

/**
 * "Mark resolved" (S15): a resolution is required, a note optional (Wires §4 note 5). Everyone who
 * was alerted gets the resolution on the channels they were alerted on.
 */
export const POST = guarded(
  async (
    request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/alerts/[checkinId]/resolve">,
  ) => {
    const { id, checkinId } = await params;
    const { user } = await requireMembership(id, "admin");
    const { resolution, note } = await readBody(request, resolveSchema);
    if (!z.uuid().safeParse(checkinId).success) return new Response(null, { status: 404, headers });
    const result = await resolveAlert(id, user, checkinId, resolution, note ?? null);
    if (result === "not_found") return new Response(null, { status: 404, headers });
    if (result === "already")
      return Response.json({ error: "already_resolved" }, { status: 409, headers });
    return new Response(null, { status: 204, headers });
  },
);
