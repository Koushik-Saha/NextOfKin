import { after } from "next/server";
import { errorKind, log } from "@/lib/log";
import type { AnalyticsEvent, AnalyticsEvents } from "./events";

// Step 20: events the server is sure of (a sign-up, a share link made, a check-in answered), sent to
// Umami's own collect endpoint. Names and the fixed data in events.ts only. The senior's pages never
// load Umami: their check-in is counted here, on the server, with no device, page or person.

/** Umami counts visits by user agent and drops ones that look like bots, so send a plain one. */
const AGENT = "Mozilla/5.0 (X11; Linux x86_64) NextOfKin/1.0";

type Args<E extends AnalyticsEvent> = AnalyticsEvents[E] extends undefined
  ? []
  : [AnalyticsEvents[E]];

/** The request Umami's tracker itself would send, or null when Umami is not configured. */
export function umamiRequest<E extends AnalyticsEvent>(name: E, ...[data]: Args<E>) {
  const script = process.env.UMAMI_SCRIPT_URL;
  const website = process.env.UMAMI_WEBSITE_ID;
  if (!script || !website) return null;
  // The tracker posts next to where it was loaded from (…/script.js → …/api/send).
  const url = new URL("api/send", script);
  const hostname = process.env.APP_URL ? new URL(process.env.APP_URL).hostname : "server";
  const payload = { website, hostname, url: "/", name, ...(data ? { data } : {}) };
  return {
    url,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": AGENT },
      body: JSON.stringify({ type: "event", payload }),
    },
  };
}

/**
 * Counts an event, after the answer has gone: never slower, never a failure for the person. A
 * failed send is logged by event name and error kind only.
 */
export function track<E extends AnalyticsEvent>(name: E, ...data: Args<E>): void {
  const request = umamiRequest(name, ...data);
  if (!request) return;
  const send = () =>
    fetch(request.url, { ...request.init, signal: AbortSignal.timeout(5_000) })
      .then((response) => {
        if (!response.ok)
          log.warn("analytics_failed", { analytics_event: name, status: response.status });
      })
      .catch((error: unknown) =>
        log.warn("analytics_failed", { analytics_event: name, error: errorKind(error) }),
      );
  try {
    after(send);
  } catch {
    // Outside a request (a script, a test): send now.
    void send();
  }
}
