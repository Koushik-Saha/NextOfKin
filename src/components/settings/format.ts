const DAY = 86_400_000;

/**
 * S14 activity times, in the parent's zone: "Tue 3:42 PM" within the last week, else "Nov 29".
 * A plain module, so the server page can format before anything reaches the browser.
 */
export function activityTime(at: Date, timeZone: string, now = new Date()): string {
  if (now.getTime() - at.getTime() < 6 * DAY) {
    const day = at.toLocaleDateString("en-US", { timeZone, weekday: "short" });
    const time = at.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
    return `${day} ${time}`;
  }
  return at.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric" });
}

/** "Jan 4, 2027": the day a deleted profile is erased for good. */
export const longDay = (at: Date, timeZone: string) =>
  at.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });
