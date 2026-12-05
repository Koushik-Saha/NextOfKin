// Calendar dates and clock times on the senior's own calendar (decision Q7), turned into exact
// moments and back, with nothing but Intl. A date is "YYYY-MM-DD", a time "HH:MM".

const DAY = 86_400_000;

/** How far ahead of UTC this zone's clocks are at this moment, in milliseconds. */
function offsetAt(moment: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(moment));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return asUtc - Math.floor(moment / 1000) * 1000;
}

/**
 * The moment the senior's clock shows this date and time. The offset is looked up twice, so a date
 * on the other side of a daylight-saving change than "now" still lands on the right hour. A time
 * that doesn't exist (clocks springing forward) moves by the hour that was skipped.
 */
export function zonedMoment(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const guess = wall - offsetAt(wall, timeZone);
  return new Date(wall - offsetAt(guess, timeZone));
}

/** The senior's calendar date at this moment. */
export function zonedDate(moment: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(moment);
}

/** The senior's clock hour (0–23) at this moment. */
export function zonedHour(moment: Date, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit" }).format(
      moment,
    ),
  );
}

/** The calendar date after this one. */
export function nextDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day) + DAY).toISOString().slice(0, 10);
}

/** "9:00 AM" on the senior's clock. */
export function zonedClock(moment: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(
    moment,
  );
}
