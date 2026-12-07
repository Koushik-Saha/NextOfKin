// Step 20: browser errors, scrubbed (src/lib/observability/scrub.ts). Off without a DSN.
// Step 24: the Sentry library is fetched only when a DSN is set, and only once the page has
// loaded, so it never competes with the card for a slow connection. Without a DSN it is never
// downloaded. The cost: an error in the first second of a page load is not reported.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  const start = () =>
    void import("@/lib/observability/browser").then(({ startBrowserSentry }) =>
      startBrowserSentry(dsn),
    );
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
