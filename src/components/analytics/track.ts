import type { AnalyticsEvent, AnalyticsEvents } from "@/lib/analytics/events";
import { analyticsPath, isTrackedPath } from "@/lib/analytics/paths";

// Step 20: what the browser tells Umami. Every send goes through clean(): the page as a pattern
// (ids and tokens replaced, no query), a fixed title (titles can carry a name), and a referrer cut
// down the same way. Nothing is sent from a page that is not tracked.

type Payload = Record<string, unknown>;
type Umami = { track: (build: (base: Payload) => Payload) => unknown };
declare global {
  interface Window {
    umami?: Umami;
  }
}

function referrer(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value, location.origin);
    if (url.origin !== location.origin) return url.origin;
    return isTrackedPath(url.pathname) ? analyticsPath(url.pathname) : "";
  } catch {
    return "";
  }
}

const clean = (base: Payload): Payload => ({
  ...base,
  url: analyticsPath(location.pathname),
  title: "NextOfKin",
  referrer: referrer(base.referrer),
});

/** Runs once the tracker has loaded (it loads async), or never if it is blocked or offline. */
function whenReady(run: (umami: Umami) => void) {
  if (window.umami) return run(window.umami);
  document
    .querySelector("script[data-website-id]")
    ?.addEventListener("load", () => window.umami && run(window.umami), { once: true });
}

let lastPage: string | null = null;

/** One page view per page (React may run an effect twice in development). */
export function trackPageview(pathname: string) {
  if (!isTrackedPath(pathname) || pathname === lastPage) return;
  lastPage = pathname;
  whenReady((umami) => umami.track(clean));
}

/** A custom event from a family page, with only the data events.ts allows. */
export function trackEvent<E extends AnalyticsEvent>(
  name: E,
  ...[data]: AnalyticsEvents[E] extends undefined ? [] : [AnalyticsEvents[E]]
) {
  if (!isTrackedPath(location.pathname)) return;
  whenReady((umami) =>
    umami.track((base) => ({ ...clean(base), name, ...(data ? { data } : {}) })),
  );
}
