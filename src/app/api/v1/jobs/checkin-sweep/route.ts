import { guarded } from "@/lib/auth/http";
import { requireCron } from "@/lib/auth/cron";
import { log } from "@/lib/log";
import { runCheckinSweep } from "@/server/jobs/checkin-sweep";

/**
 * Spec §4: internal only. Safe to call every minute; returns what each phase did. Step 20: one
 * log line per run with those counts and how long it took (a failure is logged by the wrapper).
 */
export const POST = guarded(async (request: Request) => {
  await requireCron(request);
  const started = Date.now();
  const done = await runCheckinSweep();
  log.info("checkin_sweep", { ...done, ms: Date.now() - started });
  return Response.json(done, { headers: { "Cache-Control": "no-store" } });
});
