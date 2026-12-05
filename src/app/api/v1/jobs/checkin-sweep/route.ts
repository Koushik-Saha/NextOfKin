import { guarded } from "@/lib/auth/http";
import { requireCron } from "@/lib/auth/cron";
import { runCheckinSweep } from "@/server/jobs/checkin-sweep";

/** Spec §4: internal only. Safe to call every minute; returns what each phase did. */
export const POST = guarded(async (request: Request) => {
  await requireCron(request);
  return Response.json(await runCheckinSweep(), { headers: { "Cache-Control": "no-store" } });
});
