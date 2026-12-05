import { guarded, readBody } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { checkinSettingsSchema } from "@/lib/validation/checkin";
import { getCheckinSettings, updateCheckinSettings } from "@/server/checkin-settings";

type Context = RouteContext<"/api/v1/parents/[id]/checkin-settings">;
const headers = { "Cache-Control": "no-store" };

/** S13: the check-in schedule and who is told about a miss. Any member may look. */
export const GET = guarded(async (_request: Request, { params }: Context) => {
  const { id } = await params;
  const { user } = await requireMembership(id, "viewer");
  const settings = await getCheckinSettings(id, user.id);
  if (!settings) return new Response(null, { status: 404, headers });
  return Response.json(settings, { headers });
});

/**
 * One control at a time (S13 auto-save). Turning miss alerts off, so that nobody would be told,
 * needs confirmNoAlerts: without it the answer is 409 and nothing changes.
 */
export const PATCH = guarded(async (request: Request, { params }: Context) => {
  const { id } = await params;
  const { user } = await requireMembership(id, "admin");
  const result = await updateCheckinSettings(
    id,
    user,
    await readBody(request, checkinSettingsSchema),
  );
  if (result === "confirm_needed")
    return Response.json({ error: "confirm_no_alerts" }, { status: 409, headers });
  return new Response(null, { status: 204, headers });
});
