/**
 * "Link expires Dec 30, 2026". Plain (not client-only), so the server-drawn share page can use it.
 * The time zone is required: the same instant is a different date in different places.
 */
export function formatLinkExpiry(expiresAt: Date, timeZone: string): string {
  const date = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  }).format(expiresAt);
  return `Link expires ${date}`;
}
