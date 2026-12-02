import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { insuranceSchema } from "@/lib/validation/parent";
import { saveInsurance } from "@/server/parents";

/** null removes the insurance. */
export const PUT = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/insurance">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    await saveInsurance(id, user, await readBody(request, insuranceSchema.nullable()));
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  },
);
