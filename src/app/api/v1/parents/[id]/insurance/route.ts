import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { insuranceSchema } from "@/lib/validation/parent";
import { saveInsurance } from "@/server/parents";
import { addResponse, listResponse } from "@/app/api/v1/parents/card-rows";

/** null removes the insurance. */
export const PUT = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/insurance">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    await saveInsurance(id, user, await readBody(request, insuranceSchema.nullable()));
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  },
);

/** Any member may read the list. */
export const GET = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/parents/[id]/insurance">) => {
    const { id } = await params;
    await requireMembership(id, "viewer");
    return listResponse("insurance", id);
  },
);

/** Adds one row (S09 per-section save). */
export const POST = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/insurance">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    return addResponse("insurance", id, user, request);
  },
);
