/** "08:00" → "8:00 AM", "20:30" → "8:30 PM": how the times read on screen. */
export function formatTime(time: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return time;
  const hours = Number(match[1]);
  const half = hours < 12 ? "AM" : "PM";
  return `${hours % 12 || 12}:${match[2]} ${half}`;
}

/** "Nov 29": the date part of "Last updated" and "Stopped", on the parent's calendar if known. */
export function shortDate(value: Date | string, timeZone?: string | null): string {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(timeZone ? { timeZone } : {}),
  });
}
