import { createTodaysCheckins, sendDuePrompts } from "../checkins";
import { escalateMissed } from "../escalation";

/**
 * POST /jobs/checkin-sweep runs this every minute. Each phase is idempotent per (parent, day), so
 * running it again, or twice at once, never makes a second row, text or alert.
 */
export async function runCheckinSweep(now = new Date()) {
  const created = await createTodaysCheckins(now);
  const prompted = await sendDuePrompts(now);
  const escalated = await escalateMissed(now);
  return { created, prompted, escalated };
}
