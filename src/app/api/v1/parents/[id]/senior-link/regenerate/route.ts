import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { replaceSeniorLink } from "@/server/senior";

/** Spec §4 (Step 10): a new personal link for the senior. The old one stops working at once. Shown this once. */
export const POST = guarded(
  async (
    _request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/senior-link/regenerate">,
  ) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    const replaced = await replaceSeniorLink({ parentId: id, actorUserId: user.id });
    if (!replaced?.url) return Response.json({ error: "no_senior" }, { status: 409 });
    return Response.json(
      { seniorLink: replaced.url },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  },
);
