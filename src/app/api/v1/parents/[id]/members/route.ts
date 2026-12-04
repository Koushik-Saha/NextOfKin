import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { listMembers } from "@/server/members";

/** S12: who is in the circle, the invites still waiting, the senior, and open removal requests. */
export const GET = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/parents/[id]/members">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "viewer");
    const circle = await listMembers(id, user.id);
    if (!circle) return new Response(null, { status: 404 });
    return Response.json(circle, { headers: { "Cache-Control": "no-store" } });
  },
);
