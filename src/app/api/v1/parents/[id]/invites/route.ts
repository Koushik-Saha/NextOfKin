import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { inviteSchema } from "@/lib/validation/parent";
import { createInvite } from "@/server/invites";

/** Spec §4: {role} -> {inviteUrl}. The link is in this answer only; only its hash is kept. */
export const POST = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/invites">) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    const invite = await createInvite(id, user, await readBody(request, inviteSchema));
    return Response.json(invite, { status: 201, headers: { "Cache-Control": "no-store" } });
  },
);
