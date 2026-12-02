import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { listOf, emergencyContactSchema } from "@/lib/validation/parent";
import { saveEmergencyContacts } from "@/server/parents";
import { addResponse, listResponse } from "@/app/api/v1/parents/card-rows";

/** Saves the whole list: rows with an id change, new rows are added, rows left out are removed. */
export const PUT = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/emergency-contacts">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    await saveEmergencyContacts(id, user, await readBody(request, listOf(emergencyContactSchema)));
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  },
);

/** Any member may read the list. */
export const GET = guarded(
  async (
    _request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/emergency-contacts">,
  ) => {
    const { id } = await params;
    await requireMembership(id, "viewer");
    return listResponse("emergency-contacts", id);
  },
);

/** Adds one row (S09 per-section save). */
export const POST = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/emergency-contacts">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    return addResponse("emergency-contacts", id, user, request);
  },
);
