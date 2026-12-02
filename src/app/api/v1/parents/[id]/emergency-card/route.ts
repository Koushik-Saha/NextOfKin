import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { getEmergencyCard } from "@/server/emergency-card";

/** Any member, Viewers included: read-only is about editing, not hiding. */
export const GET = guarded(
  async (_request: Request, { params }: RouteContext<"/api/v1/parents/[id]/emergency-card">) => {
    const { id } = await params;
    await requireMembership(id, "viewer");
    return Response.json(await getEmergencyCard(id), { headers: { "Cache-Control": "no-store" } });
  },
);
