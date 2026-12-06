import { createTodaysCheckins, sendDuePrompts } from "../checkins";
import { purgeDeletedParents } from "../deletion";
import { escalateMissed } from "../escalation";

/**
 * POST /jobs/checkin-sweep runs this every minute. Each phase is idempotent per (parent, day), so
 * running it again, or twice at once, never makes a second row, text or alert. The last phase
 * (Step 17) erases profiles deleted 30 or more days ago; one already erased is simply not found.
 */
export async function runCheckinSweep(now = new Date()) {
  const created = await createTodaysCheckins(now);
  const prompted = await sendDuePrompts(now);
  const escalated = await escalateMissed(now);
  const purged = await purgeDeletedParents(now);
  return { created, prompted, escalated, purged };
}
