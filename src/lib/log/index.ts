import { SENSITIVE_KEY, scrubText } from "@/lib/observability/scrub";

// Step 20: one JSON line per event on the server, for the sweep, the webhooks and failed requests.
// Counts and ids only. A field whose key looks personal or medical is dropped, and text is
// scrubbed, so a careless caller still cannot log a message body or a name.

type Field = string | number | boolean | null | undefined;
type Level = "info" | "warn" | "error";

function write(level: Level, event: string, fields: Record<string, Field>) {
  const line: Record<string, string | number | boolean | null> = {
    time: new Date().toISOString(),
    level,
    event,
  };
  for (const [key, value] of Object.entries(fields)) {
    // time, level and event are the line's own; a field never replaces them.
    if (value === undefined || key in line || SENSITIVE_KEY.test(key)) continue;
    line[key] = typeof value === "string" ? scrubText(value) : value;
  }
  (level === "info" ? console.log : console.error)(JSON.stringify(line));
}

export const log = {
  info: (event: string, fields: Record<string, Field> = {}) => write("info", event, fields),
  warn: (event: string, fields: Record<string, Field> = {}) => write("warn", event, fields),
  error: (event: string, fields: Record<string, Field> = {}) => write("error", event, fields),
};

/** The last four digits of a phone number, the most a log may hold of one. */
export function lastFour(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

/** An error's class name (TypeError, DatabaseError…), never its message, which can hold data. */
export const errorKind = (error: unknown) => (error instanceof Error ? error.name : typeof error);
