import type { Breadcrumb, Event, Exception, StackFrame } from "@sentry/nextjs";

// Step 20: what may leave the app in an error report. Nothing about a person, nothing medical, no
// message text, no secrets. An event is rebuilt from the parts known to be safe; everything else is
// dropped. Ids (UUIDs) are kept: they say which record, never what is in it.

/** Keys whose values are never sent, at any depth: a person, their health, a message, a secret. */
export const SENSITIVE_KEY =
  /name|e-?mail|phone|mobile|token|address|street|city|zip|postal|medic|drug|dose|dosage|allerg|condition|diagnos|insur|policy|note|body|message|text|cookie|auth|secret|passw|session|birth|dob|blood|doctor|contact|ssn|card|reason|resolution|instruction|answer|reply|data/i;

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const IS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Random secrets: long, with upper case, lower case and digits (share, senior and invite tokens). */
const SECRET = /[A-Za-z0-9_-]{20,}/g;
const isSecret = (word: string) =>
  word.length >= 20 && /[a-z]/.test(word) && /[A-Z]/.test(word) && /\d/.test(word);
/** A path segment that is a secret: random-looking, or anything after a route that takes one. */
const TOKEN_SEGMENT = /^[A-Za-z0-9_-]{16,}$/;
const TOKEN_ROUTES = new Set(["share", "invite", "invites", "t", "d"]);

/**
 * A URL with no query, no fragment, and every secret in its path replaced. UUIDs stay. Works on
 * full URLs and on bare paths.
 */
export function scrubUrl(value: string): string {
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  let url: URL;
  try {
    url = new URL(value, "http://relative.invalid");
  } catch {
    return "[url]";
  }
  const segments = url.pathname.split("/").map((segment, i, all) => {
    if (!segment || IS_UUID.test(segment)) return segment;
    if (TOKEN_ROUTES.has(all[i - 1]) || TOKEN_SEGMENT.test(segment)) return "[token]";
    return segment.includes("@") ? "[email]" : segment;
  });
  const path = segments.join("/");
  return full ? `${url.origin}${path}` : path;
}

/**
 * Free text (an error message, a log line) with what could be about a person taken out: quoted
 * values, the values in a database error's "Key (x)=(y)", emails, phone numbers, URLs' queries and
 * secrets. Ids stay. Our own code never puts content in a message; this is for the libraries that do.
 */
export function scrubText(value: string): string {
  const ids: string[] = [];
  return (
    value
      // UUIDs are set aside first, so no rule below can mistake one for a phone number.
      .replace(UUID, (id) => `\u0000${ids.push(id) - 1}\u0000`)
      .replace(/https?:\/\/[^\s"'<>]+/g, (url) => scrubUrl(url))
      .replace(/=\([^)]*\)/g, "=([redacted])")
      .replace(/"[^"]*"|“[^”]*”|`[^`]*`|«[^»]*»/g, '"[redacted]"')
      .replace(/[^\s@"'()<>,;:]+@[^\s@"'()<>,;:]+/g, "[email]")
      .replace(/(?<![\w-])\+?\d[\d\s().-]{6,}\d(?![\w-])/g, "[phone]")
      .replace(SECRET, (word) => (isSecret(word) ? "[token]" : word))
      .replace(/\u0000(\d+)\u0000/g, (_, i: string) => ids[Number(i)])
  );
}

type Plain = string | number | boolean | null | undefined | Plain[] | { [key: string]: Plain };

/** Objects with sensitive keys removed and strings scrubbed, to any depth (capped). */
export function scrubValue(value: unknown, depth = 0): Plain {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth > 6) return "[deep]";
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  if (typeof value === "object") {
    const out: { [key: string]: Plain } = {};
    for (const [key, item] of Object.entries(value)) {
      if (!SENSITIVE_KEY.test(key)) out[key] = scrubValue(item, depth + 1);
    }
    return out;
  }
  return undefined;
}

const pick = <T extends object, K extends keyof T>(from: T | undefined, keys: readonly K[]) => {
  if (!from) return undefined;
  const out: Partial<Pick<T, K>> = {};
  for (const key of keys) if (from[key] !== undefined) out[key] = from[key];
  return out;
};

// Console lines and clicks carry page text; a message is never needed to debug a request.
const DROPPED_CRUMBS = new Set(["console", "ui.click", "ui.input", "sentry.event"]);

/** A breadcrumb keeps when, what kind, and where (a clean URL). Never its message. */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category && DROPPED_CRUMBS.has(crumb.category)) return null;
  const data = crumb.data ?? {};
  const kept: Record<string, unknown> = {};
  for (const key of ["method", "status_code", "url", "from", "to"]) {
    const item: unknown = data[key];
    if (typeof item === "number") kept[key] = item;
    else if (typeof item === "string") kept[key] = key === "method" ? item : scrubUrl(item);
  }
  return {
    ...pick(crumb, ["timestamp", "type", "category", "level"] as const),
    ...(Object.keys(kept).length ? { data: kept } : {}),
  };
}

const frame = (f: StackFrame): StackFrame => ({
  // Source lines are our own code; local variables (`vars`) could hold anything and are dropped.
  ...pick(f, [
    "filename",
    "function",
    "module",
    "platform",
    "lineno",
    "colno",
    "abs_path",
    "context_line",
    "pre_context",
    "post_context",
    "in_app",
    "instruction_addr",
    "debug_id",
  ] as const),
  ...(f.filename ? { filename: scrubUrl(f.filename) } : {}),
  ...(f.abs_path ? { abs_path: scrubUrl(f.abs_path) } : {}),
});

const exception = (e: Exception): Exception => ({
  ...pick(e, ["type", "module", "thread_id"] as const),
  ...(e.value ? { value: scrubText(e.value) } : {}),
  ...(e.mechanism
    ? {
        mechanism: pick(e.mechanism, [
          "type",
          "handled",
          "synthetic",
          "source",
          "is_exception_group",
          "exception_id",
          "parent_id",
        ] as const) as Exception["mechanism"],
      }
    : {}),
  ...(e.stacktrace?.frames ? { stacktrace: { frames: e.stacktrace.frames.map(frame) } } : {}),
});

/** "GET /share/[token]" or a raw "GET /share/AbC…": the method, and the path scrubbed like a URL. */
function scrubTransaction(name: string): string {
  const route = /^([A-Z]+ )?(\/\S*)$/.exec(name);
  return route ? `${route[1] ?? ""}${scrubUrl(route[2])}` : scrubText(name);
}

/** Device and runtime facts, the trace ids, and Next's route: nothing about the person. */
const SAFE_CONTEXTS = ["os", "browser", "runtime", "device", "app", "cloud_resource"];

/**
 * Sentry's beforeSend. The event that leaves is rebuilt from an allowlist: the error (scrubbed),
 * where it happened (route, ids), on what device, and the internal user id. Request bodies,
 * cookies, query strings, every header but the user agent, `extra` (free-form, so anything) and
 * the machine's host name (a laptop's is often its owner's name) are gone.
 */
export function scrubEvent<T extends Event>(event: T): T {
  const contexts: NonNullable<Event["contexts"]> = {};
  // Filled by the SDK, not by us: flat facts like { name: "iOS", version: "18.1" }.
  for (const key of SAFE_CONTEXTS) {
    const facts = event.contexts?.[key];
    if (!facts) continue;
    const kept: Record<string, string | number | boolean> = {};
    for (const [fact, value] of Object.entries(facts)) {
      if (typeof value === "string") kept[fact] = scrubText(value);
      else if (typeof value === "number" || typeof value === "boolean") kept[fact] = value;
    }
    contexts[key] = kept;
  }
  const trace = event.contexts?.trace;
  if (trace) {
    contexts.trace = pick(trace, [
      "trace_id",
      "span_id",
      "parent_span_id",
      "op",
      "status",
      "origin",
    ] as const) as NonNullable<Event["contexts"]>["trace"];
  }
  const nextjs = event.contexts?.nextjs as Record<string, unknown> | undefined;
  if (nextjs) {
    contexts.nextjs = scrubValue(pick(nextjs, ["router_kind", "route_path", "route_type"])) as {
      [key: string]: Plain;
    };
  }
  const status = (event.contexts?.response as { status_code?: unknown } | undefined)?.status_code;
  if (typeof status === "number") contexts.response = { status_code: status };

  const headers = Object.entries(event.request?.headers ?? {});
  const agent = headers.find(([key]) => key.toLowerCase() === "user-agent")?.[1];
  const request = event.request
    ? {
        ...(event.request.method ? { method: event.request.method } : {}),
        ...(event.request.url ? { url: scrubUrl(event.request.url) } : {}),
        ...(agent ? { headers: { "user-agent": agent } } : {}),
      }
    : undefined;

  const userId = event.user?.id;
  const clean: Event = {
    ...pick(event, [
      "event_id",
      "type",
      "timestamp",
      "start_timestamp",
      "level",
      "platform",
      "logger",
      "release",
      "dist",
      "environment",
      "sdk",
      "fingerprint",
      "debug_meta",
      "sdkProcessingMetadata",
      "transaction_info",
    ] as const),
    ...(event.transaction ? { transaction: scrubTransaction(event.transaction) } : {}),
    ...(event.message ? { message: scrubText(event.message) } : {}),
    ...(event.exception?.values
      ? { exception: { values: event.exception.values.map(exception) } }
      : {}),
    ...(event.tags ? { tags: scrubValue(event.tags) as Event["tags"] } : {}),
    contexts,
    ...(request ? { request } : {}),
    ...(userId !== undefined && userId !== null ? { user: { id: String(userId) } } : {}),
    ...(event.breadcrumbs
      ? {
          breadcrumbs: event.breadcrumbs
            .map(scrubBreadcrumb)
            .filter((crumb): crumb is Breadcrumb => crumb !== null),
        }
      : {}),
  };
  return clean as T;
}
