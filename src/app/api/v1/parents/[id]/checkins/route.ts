import { guarded } from "@/lib/auth/http";
import { requireMembership } from "@/lib/auth/session";
import { historySchema } from "@/lib/validation/checkin";
import { listCheckins } from "@/server/checkins";

const DAY = 86_400_000;
const headers = { "Cache-Control": "no-store" };
const isoDay = (moment: number) => new Date(moment).toISOString().slice(0, 10);

/**
 * Spec §4: the check-in days in a range, for any member. The S18 history screen that reads this is
 * v1.1 (D6); the endpoint ships now because the contract has it. A year at most per request.
 */
export const GET = guarded(
  async (request: Request, { params }: RouteContext<"/api/v1/parents/[id]/checkins">) => {
    const { id } = await params;
    await requireMembership(id, "viewer");
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const range = historySchema.safeParse(query);
    if (!range.success) return Response.json({ error: "invalid_range" }, { status: 400, headers });
    const to = range.data.to ?? isoDay(Date.now());
    const from = range.data.from ?? isoDay(Date.parse(to) - 30 * DAY);
    if (Date.parse(to) - Date.parse(from) > 366 * DAY)
      return Response.json({ error: "range_too_long" }, { status: 400, headers });
    return Response.json(await listCheckins(id, from, to), { headers });
  },
);
