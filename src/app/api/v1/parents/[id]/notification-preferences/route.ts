import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { preferenceSchema } from "@/lib/validation/checkin";
import { setPreference } from "@/server/checkin-settings";

const headers = { "Cache-Control": "no-store" };

/**
 * One switch in the S13 alert matrix. A switch that leaves nobody to be told needs
 * confirmNoAlerts: without it the answer is 409 and nothing changes. Admins only.
 */
export const PUT = guarded(
  async (
    request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/notification-preferences">,
  ) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    const result = await setPreference(id, user, await readBody(request, preferenceSchema));
    if (result === "ok") return new Response(null, { status: 204, headers });
    if (result === "not_found") return new Response(null, { status: 404, headers });
    if (result === "invalid")
      return Response.json(
        { fields: { channel: "That person can’t be reached that way." } },
        { status: 422, headers },
      );
    return Response.json({ error: "confirm_no_alerts" }, { status: 409, headers });
  },
);
