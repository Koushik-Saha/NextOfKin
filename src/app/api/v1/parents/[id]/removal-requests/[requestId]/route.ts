import { z } from "zod";
import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { resolveRemovalRequest } from "@/server/members";
import { changeResponse } from "../../../../members/[memberId]/member-route";

const decisionSchema = z.object({ decision: z.enum(["remove", "dismiss"]) }).strict();

/** An Admin answers the senior's request (decision Q3): remove that person, or dismiss it. */
export const PATCH = guarded(
  async (
    request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/removal-requests/[requestId]">,
  ) => {
    const { id, requestId } = await params;
    const { user } = await requireMembership(id, "admin");
    const { decision } = await readBody(request, decisionSchema);
    if (!z.uuid().safeParse(requestId).success) return changeResponse("not_found");
    return changeResponse(await resolveRemovalRequest(id, user, requestId, decision));
  },
);
