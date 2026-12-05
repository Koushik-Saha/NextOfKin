import { z } from "zod";
import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { acknowledgeAlert } from "@/server/escalation";

const headers = { "Cache-Control": "no-store" };

/** "I'm handling this" (S15 or the push action): the first one stops every unsent miss alert. */
export const POST = guarded(
  async (
    _request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/alerts/[checkinId]/acknowledge">,
  ) => {
    const { id, checkinId } = await params;
    const { user } = await requireMembership(id, "admin");
    const found =
      z.uuid().safeParse(checkinId).success &&
      (await acknowledgeAlert(id, user, checkinId)) === "ok";
    return new Response(null, { status: found ? 204 : 404, headers });
  },
);
