import { guarded } from "@/lib/auth/http";
import { requireUser } from "@/lib/auth/session";
import { acceptInvite } from "@/server/invites";

const headers = { "Cache-Control": "no-store" };

/** S04: the signed-in account joins the circle, with the time of consent. */
export const POST = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/invites/[token]/accept">) => {
    const { token } = await params;
    const user = await requireUser();
    const result = await acceptInvite(token, user);
    if (result.ok) return Response.json({ parentId: result.parentId }, { headers });
    const status = result.state === "invalid" ? 404 : result.state === "ended" ? 410 : 409;
    return Response.json({ error: result.state }, { status, headers });
  },
);
