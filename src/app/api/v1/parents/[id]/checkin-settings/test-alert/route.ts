import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { sendTestCascade } from "@/server/escalation";

const headers = { "Cache-Control": "no-store" };

/** S13 "Send a test alert": the full cascade to the Admin pressing it only, marked as a test. 3 an hour. */
export const POST = guarded(
  async (
    _request: Request,
    { params }: RouteContext<"/api/v1/parents/[id]/checkin-settings/test-alert">,
  ) => {
    const { id } = await params;
    const { user } = await requireMembership(id, "admin");
    const sent = await sendTestCascade(id, user);
    if (!sent) return Response.json({ error: "rate_limited" }, { status: 429, headers });
    return Response.json(sent, { headers });
  },
);
