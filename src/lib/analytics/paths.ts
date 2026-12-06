// Step 20: where Umami may run. Public and family pages only. Never the senior's pages (S16/S17)
// and never a shared card (S05): a stranger in an ER is not an analytics event. An allowlist, so
// a page added later is untracked until someone decides otherwise.

const TRACKED = [
  /^\/$/,
  /^\/privacy\/?$/,
  /^\/login\/?$/,
  /^\/invite\/[^/]+\/?$/,
  /^\/dashboard(\/|$)/,
];

export function isTrackedPath(pathname: string): boolean {
  return TRACKED.some((rule) => rule.test(pathname));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What Umami is told the page was: ids and tokens replaced, no query (/dashboard/parents/[id]/card). */
export function analyticsPath(pathname: string): string {
  return pathname
    .split("/")
    .map((segment, i, all) =>
      UUID.test(segment) ? "[id]" : all[i - 1] === "invite" && segment ? "[token]" : segment,
    )
    .join("/");
}
