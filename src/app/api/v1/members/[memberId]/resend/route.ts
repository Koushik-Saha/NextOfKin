import { guarded } from "@/lib/auth/http";
import { requireMembership, requireUser } from "@/lib/auth/session";
import { resendInvite } from "@/server/invites";
import { headers, notFound, parentOf } from "../member-route";

/** A new link for a waiting invite; the old link stops working. Shown this once. Admins only. */
export const POST = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/members/[memberId]/resend">) => {
    const { memberId } = await params;
    await requireUser();
    const parentId = await parentOf(memberId);
    if (!parentId) return notFound();
    const { user } = await requireMembership(parentId, "admin");
    const invite = await resendInvite(parentId, user, memberId);
    if (!invite) return new Response(null, { status: 404, headers });
    return Response.json(invite, { status: 201, headers });
  },
);
