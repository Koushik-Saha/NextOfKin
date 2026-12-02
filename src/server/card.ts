import type { parents } from "@/db/schema";

// Step 7 builds the emergency card around this file. The stale rule lives here so the dashboard and
// the card can never disagree about it (decisions D4/Q1).

export const STALE_AFTER_DAYS = 30;
const DAY = 86_400_000;

type Meds = Pick<typeof parents.$inferSelect, "medsUpdatedAt" | "noRegularMeds">;

/** Days since the medication list was last touched, once that is 30 days or more. Otherwise null. */
export function medsStaleDays(parent: Meds, activeMeds: number, now = new Date()): number | null {
  if (activeMeds === 0 || !parent.medsUpdatedAt) return null;
  const days = Math.floor((now.getTime() - parent.medsUpdatedAt.getTime()) / DAY);
  return days >= STALE_AFTER_DAYS ? days : null;
}
