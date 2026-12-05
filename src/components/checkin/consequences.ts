import { formatTime } from "@/components/meds/format";

// S13: under every control, what it means in plain words, worked out from the values on screen
// right now (Step 11). Times are always the senior's own clock (decision Q7).

export type Schedule = {
  first: string;
  checkinTime: string | null;
  graceMinutes: number;
  missAlertsEnabled: boolean;
};

/** "11:00 AM": when the grace window ends on the senior's clock. */
export function deadline(checkinTime: string, graceMinutes: number): string {
  const [hour, minute] = checkinTime.split(":").map(Number);
  const total = (hour * 60 + minute + graceMinutes) % (24 * 60);
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return formatTime(`${hh}:${mm}`);
}

/** "a text, a phone alert and an email" */
function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export function timeLine({ first, checkinTime }: Schedule): string {
  return checkinTime
    ? `${first}’s check-in is at ${formatTime(checkinTime)}, ${first}’s time.`
    : `There is no daily check-in yet. Choose a time to start one.`;
}

export function graceLine(s: Schedule): string {
  if (!s.checkinTime) return "Once there is a check-in time, this is how long to wait.";
  const by = deadline(s.checkinTime, s.graceMinutes);
  return s.missAlertsEnabled
    ? `If there’s no check-in by ${by}, the people below are told.`
    : `If there’s no check-in by ${by}, nobody is told: miss alerts are off.`;
}

export function promptLine(s: Schedule, enabled: boolean, hasPhone: boolean): string {
  if (!enabled) return `No text. ${s.first} checks in from the link page.`;
  if (!hasPhone)
    return `${s.first} has no phone number yet, so no text can go out. The link page still works.`;
  const at = s.checkinTime ? ` at ${formatTime(s.checkinTime)}` : "";
  return `${s.first} gets a text${at} with a link to tap, and can reply OK instead.`;
}

export function missAlertsLine({ first, missAlertsEnabled }: Schedule): string {
  return missAlertsEnabled
    ? `If ${first} misses a check-in, the people below are told.`
    : `If ${first} misses a check-in, nobody will be told.`;
}

export type Person = {
  name: string;
  phone: string | null;
  email: string | null;
  hasPush?: boolean;
  /** Emergency contacts only: their own on/off. */
  notifyOnMiss?: boolean;
  channels: { push?: boolean; sms: boolean; email: boolean };
};

/** "Sarah will get a text and an email if there's no check-in by 11:00 AM." */
export function personLine(s: Schedule, person: Person): string {
  const first = person.name.trim().split(/\s+/)[0] ?? person.name;
  if (!s.missAlertsEnabled) return `${first} won’t be told: miss alerts are off.`;
  if (person.notifyOnMiss === false) return `${first} won’t be told.`;
  const ways: string[] = [];
  if (person.channels.push && person.hasPush) ways.push("a phone alert");
  if (person.channels.sms && person.phone) ways.push("a text");
  if (person.channels.email && person.email) ways.push("an email");
  const notes: string[] = [];
  if (person.channels.sms && !person.phone) notes.push("Texts need a phone number.");
  if (person.channels.email && !person.email) notes.push("Email needs an address.");
  const when = s.checkinTime
    ? ` if there’s no check-in by ${deadline(s.checkinTime, s.graceMinutes)}`
    : " if a check-in is missed";
  const sentence = ways.length
    ? `${first} will get ${list(ways)}${when}.`
    : `${first} won’t be told: nothing that can reach them is on.`;
  return [sentence, ...notes].join(" ");
}
